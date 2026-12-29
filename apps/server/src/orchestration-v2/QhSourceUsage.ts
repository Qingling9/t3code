import type {
  QhSourceUse,
  QhSourceLabel,
  QhInstructionEntry,
} from "@t3tools/contracts/orchestrationV2";
import { qhModeNote } from "./QhMode.ts";

const prompts = [
  "AGENTS.md",
  "AGENTS.override.md",
  "项目.md",
  "CLAUDE.md",
  "GEMINI.md",
  "continuity.md",
  "title-policy.md",
  "catalog-policy.md",
];
const hooks = [
  "SessionStart",
  "SessionEnd",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "Stop",
  "PreCompact",
  "PostCompact",
  "Notification",
  "PermissionRequest",
  "SubagentStart",
  "SubagentStop",
  "Setup",
  "TaskCompleted",
  "InstructionsLoaded",
  "TeammateIdle",
  "ConfigChange",
  "WorktreeCreate",
  "WorktreeRemove",
  "notify",
];
const injections = [
  "threadTitleInstructions",
  "reviewGuideInstructions",
  "branchNameInstructions",
  "sourceControlWritingStyle",
  "developer_instructions",
  "user_instructions",
  "instructions",
  "model_instructions_file",
];
const normal = (s: string) => s.replaceAll("_", "").replaceAll("-", "").toLowerCase();
export function hookName(event: unknown) {
  return typeof event === "string" && event.length < 64
    ? (hooks.find((key) => normal(key) === normal(event)) ?? "Hook")
    : "Hook";
}
function knownFile(p: string) {
  const file = p.replaceAll("\\", "/").split("/").pop()?.toLowerCase();
  return prompts.find((n) => n.toLowerCase() === file);
}
export function safeSkillName(value: string) {
  return value.length <= 100 &&
    /^(?:[\p{L}\p{N}_.-]+:)?[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(value) &&
    !/(?:^|:)(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|eyJ)|[a-f0-9]{32,}/i.test(value)
    ? value
    : null;
}
export function qhSourceInventory(
  entries: readonly QhInstructionEntry[],
  skills: readonly { name: string; enabled: boolean }[],
) {
  const labels = new Map<string, QhSourceLabel>();
  const add = (category: QhSourceLabel["category"], label: string | undefined | null) => {
    if (label && labels.size < 512)
      labels.set(category + ":" + label.toLowerCase(), { category, label });
  };
  for (const entry of entries) {
    if (entry.category === "md") add("md", knownFile(entry.label));
    if (entry.category === "hook") add("hook", hookName(entry.label));
    if (entry.category === "injection")
      add("injection", injections.includes(entry.label) ? entry.label : "instructions");
  }
  for (const skill of skills) if (skill.enabled) add("skill", safeSkillName(skill.name));
  return [...labels.values()];
}

// Only recognize a single direct read. Citing a file in prose, echoing a path
// or including a reference inside a script is not evidence that it was read.
export function promptRead(tool: string, body: string, command: string) {
  if (/^(?:read|read_file|view_file)$/i.test(tool)) {
    try {
      const value = JSON.parse(body) as Record<string, unknown>;
      const path = value.file_path ?? value.path ?? value.file;
      return typeof path === "string" ? knownFile(path) : undefined;
    } catch {
      return undefined;
    }
  }
  const match =
    /^\s*(?:Get-Content\s+(?:(?:-LiteralPath|-Path|-Raw)\s+)*|cat\s+|type\s+)(["']?)([^;|&\x60\r\n<>"']+?\.md)\1(?:\s+-(?:Encoding\s+utf-?8|Raw|TotalCount\s+\d+|First\s+\d+))*\s*$/i.exec(
      command,
    );
  return match && !/\$\(|\x00/.test(match[2]!) ? knownFile(match[2]!) : undefined;
}
export type SourceObservation = Omit<QhSourceUse, "count" | "last"> & { turn: string; at: string };
export function suppliedSource(role: string, text: string): QhSourceLabel | undefined {
  if (role === "developer" || role === "user") {
    const first = text.trimStart().slice(0, 500);
    if (
      /^# AGENTS(?:\.override)?\.md instructions\b/i.test(first) &&
      text.includes("<INSTRUCTIONS>") &&
      text.includes("</INSTRUCTIONS>")
    )
      return {
        category: "md",
        label: first.startsWith("# AGENTS.override.md") ? "AGENTS.override.md" : "AGENTS.md",
      };
    if (/^<hook_context(?:>|\s)/.test(first)) return { category: "hook", label: "Hook" };
    if (role === "developer" && /^<developer_instructions>/.test(first))
      return { category: "injection", label: "developer_instructions" };
    if (/^<user_instructions>/.test(first))
      return { category: "injection", label: "user_instructions" };
    if (/^<instructions>/.test(first)) return { category: "injection", label: "instructions" };
    if (text.includes("<qh_mode>")) {
      for (const enabled of [true, false]) {
        const note = qhModeNote(enabled);
        if (first.startsWith(note + "\n\n") || text.includes("\n\n" + note + "\n\nUser message:\n"))
          return { category: "injection", label: enabled ? "qh-mode-on" : "qh-mode-off" };
      }
    }
  }
  return undefined;
}
export function collectUse(store: Map<string, QhSourceUse>, item: Omit<SourceObservation, "turn">) {
  const key = JSON.stringify([item.category, item.label.toLowerCase(), item.evidence]);
  const prior = store.get(key);
  if (!prior && store.size >= 512) return false;
  const last = (prior?.last ?? "") > item.at ? prior!.last : item.at;
  store.set(key, {
    category: item.category,
    label: item.label,
    evidence: item.evidence,
    count: (prior?.count ?? 0) + 1,
    last,
  });
  return true;
}
