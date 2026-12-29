// oxlint-disable effecttsgo/node-builtin-import -- Use only the installed user's authenticated CLI, never an executable in a project.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { QhRuleStatus, QhRuleAction } from "@t3tools/contracts/ipc";
import { localDirectory } from "./globalAgents.ts";
import {
  currentRevision,
  installRules,
  readLocal,
  recoverRules,
  ruleLocation,
  setSource,
} from "./qhModeFiles.ts";
import {
  decodeJson,
  digestOf,
  record,
  requireRule,
  RuleError,
  isRuleError,
  verifyForward,
  verifyPackage,
  versionOf,
} from "./qhModePackage.ts";

type Source = { repo: string; id: number; enabled: boolean };
export type ReadGithub = (route: string, binary?: boolean) => Promise<Buffer>;
export function githubReader(env: NodeJS.ProcessEnv): ReadGithub {
  return async (route, binary = false) => {
    const roots = [
      env.ProgramFiles,
      env.LOCALAPPDATA && NodePath.join(env.LOCALAPPDATA, "Programs"),
    ];
    let command: string | undefined;
    for (const root of roots) {
      if (!root || !localDirectory(root)) continue;
      const candidate = NodePath.join(root, "GitHub CLI", "gh.exe");
      if ((await NodeFSP.lstat(candidate).catch(() => null))?.isFile()) {
        command = candidate;
        break;
      }
    }
    requireRule(command, "cli");
    const cli = command;
    const safeEnv: NodeJS.ProcessEnv = {
      GH_PROMPT_DISABLED: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
      GIT_TERMINAL_PROMPT: "0",
      GH_HOST: "github.com",
      NO_COLOR: "1",
    };
    // Rely on the GitHub CLI's existing OS login. No keys, user agent logs,
    // debug output or shell strings cross the desktop bridge.
    for (const key of [
      "USERPROFILE",
      "HOMEDRIVE",
      "HOMEPATH",
      "LOCALAPPDATA",
      "APPDATA",
      "SystemRoot",
      "WINDIR",
      "TEMP",
      "TMP",
      "HTTPS_PROXY",
      "HTTP_PROXY",
      "NO_PROXY",
      "GH_CONFIG_DIR",
    ]) {
      if (env[key]) safeEnv[key] = env[key];
    }
    const args = ["api", "--hostname", "github.com", "--method", "GET"];
    if (binary) args.push("-H", "Accept: application/octet-stream");
    args.push(route);
    return new Promise<Buffer>((resolve, reject) => {
      NodeChildProcess.execFile(
        cli,
        args,
        {
          cwd: NodePath.dirname(cli),
          env: safeEnv,
          encoding: "buffer",
          windowsHide: true,
          shell: false,
          timeout: 20_000,
          maxBuffer: 524288,
        },
        (err, result, stderr) => {
          if (err) {
            const denied = /HTTP (?:401|403|404)|not logged|gh auth login/i.test(
              stderr.toString("utf8"),
            );
            reject(new RuleError({ reason: denied ? "access" : "offline" }));
          } else resolve(result);
        },
      );
    });
  };
}

function safeSource(data: Record<string, unknown>): Source {
  const { repo, id, enabled } = data;
  requireRule(
    typeof repo === "string" &&
      /^[a-z\d][a-z\d-]{0,38}\/qingling-mode$/i.test(repo) &&
      typeof id === "number" &&
      Number.isSafeInteger(id) &&
      id > 0 &&
      typeof enabled === "boolean",
  );
  return { repo, id, enabled };
}
async function verifyRepo(read: ReadGithub, previous: Source | null) {
  const owner = previous ? previous.repo.split("/")[0] : decodeJson(await read("user")).login;
  requireRule(typeof owner === "string" && /^[a-z\d][a-z\d-]{0,38}$/i.test(owner));
  const repo = owner + "/qingling-mode";
  const value = decodeJson(await read("repos/" + repo));
  requireRule(
    value.private === true &&
      typeof value.full_name === "string" &&
      value.full_name.toLowerCase() === repo.toLowerCase() &&
      (previous === null || previous.id === value.id),
    "access",
  );
  return safeSource({ repo, id: value.id, enabled: true });
}
async function downloadPackage(
  read: ReadGithub,
  source: Source,
  prior: { version: string; digest: string } | null,
) {
  const base = "repos/" + safeSource(source).repo + "/releases/";
  const release = decodeJson(await read(base + "latest"));
  requireRule(
    release.draft === false &&
      release.prerelease === false &&
      typeof release.tag_name === "string" &&
      release.tag_name.startsWith("v") &&
      Array.isArray(release.assets),
  );
  const version = versionOf(release.tag_name.slice(1));
  const assets = release.assets
    .map(record)
    .filter((row) => row.name === "qingling-mode-" + version + ".json");
  const asset = assets[0];
  requireRule(
    asset &&
      assets.length === 1 &&
      asset.state === "uploaded" &&
      typeof asset.id === "number" &&
      asset.id > 0 &&
      Number.isSafeInteger(asset.id) &&
      typeof asset.size === "number" &&
      asset.size > 0 &&
      asset.size <= 262144 &&
      typeof asset.digest === "string" &&
      asset.digest.startsWith("sha256:"),
  );
  const digest = digestOf(asset.digest.slice(7));
  if (prior) {
    verifyForward(version, prior.version);
    if (version === prior.version) requireRule(digest === prior.digest);
  }
  const data = await read(base + "assets/" + String(asset.id), true);
  requireRule(data.length === asset.size);
  return verifyPackage(data, version, digest);
}
const hours = 60 * 60 * 1000;
export const off: QhRuleStatus = {
  phase: "off",
  enabled: false,
  version: null,
  available: null,
  checkedAt: null,
  conflicts: [],
};

export function makeRuleUpdater(
  stateDir: string,
  codex: string,
  read: ReadGithub,
  now: () => number,
  notify: (value: QhRuleStatus) => void,
) {
  let state: QhRuleStatus = off;
  let busy: Promise<QhRuleStatus> | undefined;
  let initialized = false;
  let dueAt = 0;
  let retry = 0;
  function change(fields: Partial<QhRuleStatus>) {
    state = { ...state, ...fields };
    notify(state);
    return state;
  }
  async function work(action: QhRuleAction | "timer") {
    try {
      const location = await ruleLocation(stateDir, codex);
      const { directory } = location;
      await recoverRules(location);
      const raw = await readLocal(directory, "source.json");
      const source = raw ? safeSource(raw) : null;
      const prior = await currentRevision(directory);
      const base = { version: prior?.version ?? null, conflicts: [], available: null };
      if (action === "pause" || (!source?.enabled && action !== "enable")) {
        if (action === "pause" && source?.enabled)
          await setSource(directory, { ...source, enabled: false });
        return change({ ...off, ...base });
      }
      change({ ...base, phase: "checking", enabled: !!source?.enabled });
      const verified = await verifyRepo(read, source);
      if (!source?.enabled) {
        await setSource(directory, verified);
        change({ enabled: true });
      }
      const content = await downloadPackage(read, verified, prior);
      const result = await installRules(location, content, prior);
      retry = 0;
      return change({
        phase: result.conflicts.length ? "conflict" : result.changed ? "applied" : "current",
        version: result.conflicts.length ? base.version : content.version,
        conflicts: result.conflicts,
        available: content.version,
        checkedAt: now(),
      });
    } catch (error) {
      return change({
        phase: isRuleError(error) ? error.reason : "unsafe",
        checkedAt: now(),
      });
    } finally {
      initialized = true;
      dueAt =
        now() +
        (state.phase === "offline"
          ? Math.min(30, 2 ** Math.min(retry++, 5)) * 60000
          : state.phase === "access" || state.phase === "cli"
            ? hours
            : 6 * hours);
    }
  }
  return {
    run(action: QhRuleAction | "timer"): Promise<QhRuleStatus> {
      if (action === "status") return Promise.resolve(state);
      if (busy) return busy;
      if (
        initialized &&
        ((action === "timer" && (now() < dueAt || !state.enabled)) ||
          (action === "retry" && (!state.enabled || state.phase !== "offline")))
      )
        return Promise.resolve(state);
      busy = work(action).finally(() => {
        busy = undefined;
      });
      return busy;
    },
  };
}
