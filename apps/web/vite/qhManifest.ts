// oxlint-disable effecttsgo/node-builtin-import -- Vite config runs synchronously before the app runtime.
import * as NodeChildProcess from "node:child_process";

const scopes = [
  ["mobile", /^apps\/mobile(?:-nitro)?\//],
  [
    "sharing",
    /\/(ConnectionsSettings|AuthorizedClientsSettings|LinkedEnvironmentsSettings|EnvironmentsMap|ConnectDeviceApproval)|\/(peer|guest|relay|auth|tailscale|ssh)\/|T3Connect|Tailscale|[Qq]hLinkedClients|DesktopWebLink|DesktopClerk|[Cc]odexAuthHandoff|providerAuthReturnUrl/,
  ],
  ["hierarchy", /Hierarchy|ChatView/],
  ["usage", /[Qq]uota|[Uu]sage|\/http\.ts|\/server\.ts/],
  ["controls", /DeviceCustomization|BranchToolbar|QuickModel|ChatComposer/],
  ["branding", /assets\/|public\/|branding|Logo|SidebarChrome|icon\.|index\.html|BuildStamp/],
  [
    "desktop",
    /[Uu]pdate|[Rr]elease|[Dd]esktop|windowsNoConsole|native\/resource-monitor\/|apps\/server\/src\/bin\.ts$|qhManifest|[Qq]h(Settings|Alignment|File|Identical)|settingsSearch|SettingsSidebar|SettingsScope|settings\.qh|versionSkew|routeTree|vite\.config/,
  ],
  ["terminal", /terminal/i],
  [
    "source",
    /\/(git|vcs|sourceControl|source-control-[^/]+|pullRequest|review)\/|GitDiff|GitPanel/,
  ],
  ["orchestration", /\/(orchestration-v2|persistence|scheduling|scheduledTasks|workflows)\//],
  ["providers", /\/(provider|provider-[^/]+|effect-acp|effect-codex-app-server|mcp|mcpApps)\//],
  ["other", /.*/],
] as const;

const scopeFor = (path: string) => scopes.find(([, pattern]) => pattern.test(path))?.[0] ?? "other";

export function qhManifest(root: string, workingTree: boolean, identical?: [string, string][]) {
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 16_000_000,
    }).trimEnd();
  const tracked = (path: string) => Boolean(path) && !path.startsWith(".repos/");
  const base = "v0.1.17";
  const upstream = "7d83e0cad934e53da313b1e4e410695d9706669d";
  try {
    const revision = git("rev-parse", "HEAD");
    const paths = (ref: string) =>
      git("ls-tree", "-rz", "--name-only", ref).split("\0").filter(tracked);
    const original = new Set(paths(upstream));
    const current = new Set(
      workingTree
        ? git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
            .split("\0")
            .filter(tracked)
        : paths(revision),
    );
    const changes = git(
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      upstream,
      ...(workingTree ? [] : [revision]),
    )
      .split("\0")
      .filter(tracked);
    if (workingTree) {
      for (const path of git("ls-files", "-z", "--deleted").split("\0")) current.delete(path);
      for (const path of current)
        if (!original.has(path) && !changes.includes(path)) changes.push(path);
    }
    const files = changes.sort().map((path) => ({
      path,
      scope: scopeFor(path),
      status: !original.has(path) ? "added" : !current.has(path) ? "deleted" : "modified",
    }));
    const unchanged = original.size - files.filter((file) => file.status !== "added").length;
    const changed = new Set(changes);
    const counts = new Map<string, number>();
    for (const path of original) {
      if (changed.has(path)) continue;
      const key = scopeFor(path);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      identical?.push([key, path]);
    }
    const sections = scopes.map(([key]) => ({ key, same: counts.get(key) ?? 0 }));
    return { base, upstream, revision, workingTree, unchanged, files, sections };
  } catch (error) {
    if (process.env.GITHUB_ACTIONS === "true") throw error;
    return null;
  }
}
