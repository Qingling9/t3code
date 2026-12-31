// oxlint-disable effecttsgo/node-builtin-import -- stat and recheck the open descriptor to reject redirected instruction files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parse as parseToml } from "smol-toml";
import type { QhInstructionEntry } from "@t3tools/contracts/orchestrationV2";

export function qhObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function knownError(error: unknown) {
  return qhObject(error).code === "ENOENT" || qhObject(error).code === "ENOTDIR";
}

// No file parameter from the wire. Reject links to unrelated files, named pipes,
// network shares and oversized configuration; previews never execute Markdown/HTML.
async function readKnown(root: string, name: string, limit: number) {
  if (!root || !NodePath.isAbsolute(root) || /^[\\/]{2}/.test(root)) return null;
  const file = NodePath.join(root, name);
  try {
    const meta = await NodeFSP.lstat(file);
    if (!meta.isFile() || meta.isSymbolicLink() || meta.nlink > 1) return null;
    const base = await NodeFSP.realpath(root);
    if (NodePath.relative(base, await NodeFSP.realpath(file)) !== NodePath.normalize(name))
      return null;
    const handle = await NodeFSP.open(file, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.ino !== meta.ino || stat.dev !== meta.dev) return null;
      const buffer = Buffer.alloc(Math.min(limit, stat.size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const text = buffer.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "");
      if (text.includes("\0")) return null;
      return { text, clipped: stat.size > bytesRead };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (knownError(error)) return null;
    throw error;
  }
}

// Only the registered skill directory may be a junction. Never follow a redirected file
// or search the project. Reject truncated, malformed or oversized instructions.
export async function readLargeTaskSkill(home: string) {
  for (const root of [".agents", ".codex"]) {
    const dir = NodePath.join(home, root, "skills", "large-task");
    const record = await readKnown(dir, "SKILL.md", 48 * 1024);
    if (!record) continue;
    if (record.clipped) return undefined;
    const source = record.text.replaceAll("\r\n", "\n");
    const metadata = /^---\n([\s\S]+?)\n---\n/u.exec(source);
    if (!metadata || !/^name:\s*["']?large-task["']?\s*$/mu.test(metadata[1] ?? ""))
      return undefined;
    const body = source.slice(metadata[0].length).trim();
    if (!body || body.includes("</qh_large_task>")) return undefined;
    return body;
  }
  return undefined;
}

export function qhPreview(text: string) {
  return text
    .slice(0, 24_000)
    .replace(
      /-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi,
      "[…]",
    )
    .replace(
      /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|Bearer\s+[^\s]+)\b/gi,
      "[…]",
    )
    .replace(
      /((?:token|api[-_ ]?key|password|secret|密码|密钥)\s*["']?\s*[:=：]\s*)[^\r\n]+/gi,
      "$1[…]",
    );
}

export async function collectQhInstructions(input: {
  userHome: string;
  codexHomes: readonly string[];
  inventoryOnly?: boolean | undefined;
  workspace?: string | undefined;
  project?: string | undefined;
  mappedGuide?: string | undefined;
}) {
  const entries: QhInstructionEntry[] = [];
  let partial = false;
  const add = (entry: QhInstructionEntry) => {
    if (entries.length < 128) entries.push(entry);
    else partial = true;
  };
  const seen = new Set<string>();
  const folder = async (root: string, label: string, names: string[]) => {
    for (const name of names) {
      const path = NodePath.join(root, name);
      if (seen.has(path)) continue;
      seen.add(path);
      try {
        const md = name.endsWith(".md");
        const file = await readKnown(root, name, md ? 96 * 1024 : 512 * 1024);
        if (!file) continue;
        if (md) {
          add({
            category: "md",
            label: NodePath.basename(name),
            source: label + " · " + path,
            text: qhPreview(file.text),
            clipped: file.clipped || file.text.length > 24000,
          });
          continue;
        }
        if (file.clipped) {
          partial = true;
          continue;
        }
        const config = qhObject(
          name.endsWith(".toml") ? parseToml(file.text) : JSON.parse(file.text),
        );
        // Only user-supplied instruction fields and event names. No shell commands,
        // plugin secrets, environment values, hidden policy, or system configuration.
        for (const key of ["developer_instructions", "user_instructions", "instructions"]) {
          const text = config[key];
          if (typeof text === "string" && text.trim())
            add({
              category: "injection",
              label: key,
              source: path,
              text: qhPreview(text),
              clipped: text.length > 24000,
            });
        }
        if (typeof config.model_instructions_file === "string") {
          add({
            category: "injection",
            label: "model_instructions_file",
            source: path,
            text: NodePath.basename(config.model_instructions_file),
            clipped: false,
          });
        }
        if (Array.isArray(config.notify))
          add({ category: "hook", label: "notify", source: path, text: "command", clipped: false });
        for (const [event, groups] of Object.entries(qhObject(config.hooks))) {
          if (!/^[\w.-]{1,72}$/.test(event) || !Array.isArray(groups)) continue;
          for (const item of groups) {
            const hooks = qhObject(item).hooks;
            if (!Array.isArray(hooks)) continue;
            for (const action of hooks) {
              const kind = qhObject(action).type;
              const safe =
                typeof kind === "string" && ["command", "prompt", "agent", "http"].includes(kind)
                  ? kind
                  : "hook";
              add({ category: "hook", label: event, source: path, text: safe, clipped: false });
            }
          }
        }
      } catch {
        partial = true;
      }
    }
  };
  for (const root of input.codexHomes.slice(0, 6)) {
    await folder(root, "Codex", [
      "AGENTS.override.md",
      "AGENTS.md",
      ...(input.inventoryOnly ? ["continuity.md"] : []),
      "config.toml",
      "hooks.json",
    ]);
  }
  await folder(input.userHome, "~", [
    ".claude/CLAUDE.md",
    ".claude/settings.json",
    ".gemini/GEMINI.md",
  ]);
  const names = [
    "AGENTS.override.md",
    "AGENTS.md",
    "项目.md",
    "CLAUDE.md",
    ".claude/CLAUDE.md",
    "GEMINI.md",
    ".codex/config.toml",
    ".codex/hooks.json",
    ".claude/settings.json",
    ".claude/settings.local.json",
  ];
  for (const root of [input.workspace, input.project]) {
    if (root) await folder(root, root === input.project ? "Project" : "Workspace", names);
  }
  if (input.mappedGuide) await folder(input.mappedGuide, "Project", ["项目.md"]);
  return { entries, partial };
}
