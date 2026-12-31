// oxlint-disable effecttsgo/node-builtin-import -- synchronous record fingerprints compare retained items without keeping private message bodies.
import * as NodeCrypto from "node:crypto";
import type { QhContextSample, QhParts, QhSkillMark } from "@t3tools/contracts/orchestrationV2";
import {
  suppliedSource,
  promptRead,
  hookName,
  type SourceObservation,
  safeSkillName,
} from "./QhSourceUsage.ts";
import { qhObject as object } from "./QhInstructions.ts";

type Row = Record<string, unknown>;
type Part = keyof QhParts;
const blank = () => ({
  system: 0,
  rules: 0,
  skills: 0,
  user: 0,
  assistant: 0,
  definitions: 0,
  calls: 0,
  results: 0,
  environment: 0,
});
const str = (value: unknown) => (typeof value === "string" ? value : "");
export const qhCount = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const keyOf = (key: Part, text: string) =>
  NodeCrypto.createHash("sha256").update(key).update(text).digest("hex");
const safeId = (value: unknown) => (/^[\w.:-]{1,128}$/.test(str(value)) ? str(value) : "");
const modelOf = (value: unknown) => (/^[\w.:/-]{1,120}$/.test(str(value)) ? str(value) : null);

// The rough units describe visible text, not the host's tokenizer. In particular
// images, opaque reasoning, private prompts and framing do not become fake tokens.
export function qhTextUnits(text: string) {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    units += n < 128 ? 1 : n < 0x2e80 ? 2 : 4;
  }
  return Math.ceil(units / 4);
}

function visibleText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  let result = "";
  for (const part of value) {
    const item = object(part);
    const text = str(item.text);
    if (text) result += text + "\n";
  }
  return result;
}

function skillId(value: string) {
  return safeSkillName(value.trim().replace(/^["']|["']$/g, ""));
}

function readAction(tool: string, body: string) {
  // Only interpret a tool that can read a file. A schema's "type" property,
  // a proposed command, a filename or a tool description is not an actual read.
  const native = /^(?:[a-z0-9_]+[./])?(?:skills__read|skills[./]read)$/i.test(tool);
  const shell =
    /^(?:[a-z0-9_]+[./])?(?:exec|exec_command|shell|shell_command|bash|powershell|js|python)$/i.test(
      tool,
    );
  let text = body.slice(0, 24000);
  if (shell && text.startsWith("{")) {
    try {
      const input = object(JSON.parse(text));
      const command = input.command ?? input.cmd ?? input.code ?? input.input;
      text = Array.isArray(command) ? command.map(str).join(" ") : str(command) || text;
    } catch {
      /* a custom tool may take code instead of JSON */
    }
  }
  text = text.replaceAll("\\n", "\n").replaceAll("\\r", "\r").replaceAll("\\", "/");
  const readSkill = native || (shell && /(?:\btools\.)?skills__read\s*\(\s*\{/.test(text));
  const file =
    /^(read|read_file|view_file)$/i.test(tool) ||
    (shell &&
      /(?:\b(?:Get-Content|cat|head|tail|sed)\s+[^\r\n;|]|(?:^|[;&|\n])\s*type\s+["'./~\w]|\b(?:ReadAllText|ReadAllLines|readFile(?:Sync)?|read_text|read_bytes)\s*\(|\bopen\s*\([^)\n]{1,300}\)\s*(?:\.read|as\s+\w+))/i.test(
        text,
      ));
  const candidates = new Set<string>();
  if (readSkill) {
    for (const m of text.matchAll(
      /(?:^|[,{ \t])["']?package["']?\s*:\s*["']([^"'\r\n]{1,130})["']/g,
    )) {
      const name = skillId(m[1] ?? "");
      if (name) candidates.add(name);
    }
  }
  if (file && /skill\.md\b/i.test(text)) {
    for (const m of text.matchAll(/\/([^/"'\s]{1,130})\/+skill\.md\b/gi)) {
      const name = skillId(m[1] ?? "");
      if (name) candidates.add(name);
    }
  }
  return {
    prompt: file ? promptRead(tool, body, text) : undefined,
    read: file || readSkill,
    skill: readSkill || (file && /skill\.md\b/i.test(text)),
    candidates,
    native: readSkill,
  };
}

function readSucceeded(output: string) {
  const preview = output.trimStart().slice(0, 2400);
  if (
    !preview ||
    /^(?:error:|failed to read\b|the system cannot find|系统找不到|无法找到)/i.test(preview)
  )
    return false;
  if (
    /(?:Process exited with code|Exit code:|exit_code["']?\s*:)\s*-?[1-9]|(?:isError|is_error)["']?\s*:\s*true|["']error["']\s*:\s*(?:["']|\{)/i.test(
      preview,
    )
  )
    return false;
  return !/(?:Error:.*skills__read|FileNotFoundError:|CommandNotFoundException|AccessDenied|UnauthorizedAccess|Cannot find path|No such file or directory|File not found|Permission denied|Access (?:is )?denied|拒绝访问|找不到路径|无法访问该文件|无法打开文件)/i.test(
    preview,
  );
}

function skillReads(action: ReturnType<typeof readAction>, output: string) {
  if (!action.skill) return [];
  const names = new Set<string>();
  const plain = output.slice(0, 100000).replaceAll("\\n", "\n").replaceAll("\\r", "\r");
  // A path in a command, grep hit, or a skill name in a prompt is not proof of loading.
  for (const m of plain.matchAll(
    /(?:^|[\r\n])\s*---\s*\r?\n((?:(?!---)[\s\S]){1,3500}?)\r?\n---(?:\r?\n|$)/g,
  )) {
    const header = m[1] ?? "";
    const name = skillId(/(?:^|\n)name:\s*([^\r\n]+)/.exec(header)?.[1] ?? "");
    if (!name || !/(?:^|\n)description\s*:/.test(header)) continue;
    const match = [...action.candidates].find(
      (key) =>
        key.toLowerCase() === name.toLowerCase() ||
        key.toLowerCase().endsWith(":" + name.toLowerCase()),
    );
    if (match || !action.candidates.size) names.add(name);
  }
  if (
    action.native &&
    action.candidates.size === 1 &&
    !names.size &&
    /["'](?:contents|skill_root)["']\s*:\s*["']/.test(plain)
  )
    for (const name of action.candidates) names.add(name);
  return [...names].slice(0, 12);
}

function messageKind(role: string, text: string): Part | null {
  if (role === "developer" || role === "system") return "system";
  if (role === "assistant") return "assistant";
  if (role !== "user") return null;
  const first = text.trimStart().slice(0, 128);
  if (
    /^(?:# AGENTS(?:\.override)?\.md instructions|<user_instructions>|<instructions>)/i.test(first)
  )
    return "rules";
  if (/^<skill>/.test(first)) return "skills";
  if (
    /^<(?:environment_context|subagent_notification|turn_aborted|app-context|permissions instructions|hook_context|collaboration_mode)\b/.test(
      first,
    )
  )
    return "environment";
  return "user";
}

interface Point {
  turn: string;
  data: QhContextSample;
}
interface Tag {
  turn: string;
  name: string;
  at: string;
  evidence: QhSkillMark["evidence"];
}
interface Fingerprint {
  key: string;
  turn: string;
  part: Part;
}
const maxPoints = 12000;
const maxKeys = 10000;

export class QhRollout {
  validated = false;
  incomplete = false;
  skipped = 0;
  private at = "";
  private turn = "";
  private model: string | null = null;
  private window: number | null = null;
  private lastUsed: number | null = null;
  private lastReply: {
    turn: string;
    at: string;
    model: string | null;
    usage: Row;
    foreign: boolean;
  } | null = null;
  private lastTotal: number | null = null;
  private ids = new Set<string>();
  private action = new Map<string, ReturnType<typeof readAction>>();
  private list: Fingerprint[] = [];
  private base = 0;
  private parts = blank();
  private additions = blank();
  private names = new Set<string>();
  private flags = new Set<string>();
  private reads = 0;
  private suspended = false;
  readonly points: Point[] = [];
  readonly tags: Tag[] = [];
  readonly observations: SourceObservation[] = [];
  private observe(item: Omit<SourceObservation, "turn" | "at">, turn = this.turn) {
    if (!turn) return;
    if (this.observations.length >= 8192) {
      this.incomplete = true;
      return;
    }
    this.observations.push({ ...item, turn, at: this.at });
  }
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }

  skip() {
    this.incomplete = true;
    this.skipped++;
  }

  push(line: string) {
    let item: Row;
    try {
      item = object(JSON.parse(line));
    } catch {
      this.skip();
      return;
    }
    const data = object(item.payload);
    const kind = str(data.type);
    const ts = str(item.timestamp);
    if (!this.validated) {
      if (item.type !== "session_meta" || data.id !== this.id)
        throw new Error("Unmatched Codex session");
      this.validated = true;
    }
    if (this.suspended && item.type !== "session_meta") return;
    this.at = ts.length <= 35 && Number.isFinite(Date.parse(ts)) ? ts : "";
    switch (item.type) {
      case "session_meta": {
        if (data.id !== this.id) {
          this.suspended = true;
          break;
        }
        this.suspended = false;
        this.base = qhTextUnits(str(object(data.base_instructions).text));
        this.parts.system = this.base;
        break;
      }
      case "turn_context":
        this.turn = safeId(data.turn_id);
        this.model = modelOf(data.model);
        break;
      case "response_item":
        this.content(data, false);
        break;
      case "token_usage_record": {
        const id = safeId(data.response_id);
        const turn = safeId(data.turn_id);
        const foreign = this.suspended || !!(data.thread_id && data.thread_id !== this.id);
        if (id && this.ids.has(id)) {
          this.lastReply = null;
          break;
        }
        if (id) {
          if (this.ids.size >= maxPoints * 2) {
            this.ids.clear();
            this.incomplete = true;
          }
          this.ids.add(id);
        }
        this.lastReply = {
          turn,
          at: this.at,
          model: modelOf(data.model),
          usage: object(data.usage),
          foreign,
        };
        break;
      }
      case "event_msg": {
        if (kind === "task_started") {
          this.turn = safeId(data.turn_id);
          this.window = qhCount(data.model_context_window);
          this.lastReply = null;
        } else if (kind === "token_count") {
          const info = object(data.info);
          const usage = object(info.last_token_usage);
          const used = qhCount(usage.total_tokens);
          if (used === null) break;
          const total = qhCount(object(info.total_token_usage).total_tokens);
          const pending = this.lastReply;
          this.lastReply = null;
          if (total !== null && total === this.lastTotal && !pending) break;
          this.lastTotal = total;
          this.window = qhCount(info.model_context_window) ?? this.window;
          if (pending?.foreign || this.suspended) {
            this.resetDelta();
            this.lastUsed = null;
            break;
          }
          this.save(
            "usage",
            used,
            null,
            pending?.turn || this.turn,
            pending?.model ?? this.model,
            usage,
          );
        } else if (kind === "thread_rolled_back" || kind === "context_pruned") {
          this.incomplete = true;
          this.save(kind === "thread_rolled_back" ? "rollback" : "prune", null, null);
          this.lastUsed = null;
          this.action.clear();
        } else if (kind === "hook_completed" || kind === "hook_started") {
          this.flags.add("hook");
          const hook = object(data.hook);
          if (!data.thread_id || data.thread_id === this.id) {
            this.observe(
              {
                category: "hook",
                label: hookName(
                  data.event_name ??
                    data.hook_event_name ??
                    data.event ??
                    hook.event_name ??
                    hook.event,
                ),
                evidence: kind === "hook_completed" ? "finished" : "started",
              },
              data.turn_id === undefined ? this.turn : safeId(data.turn_id),
            );
          }
        }
        break;
      }
      case "compacted": {
        this.lastReply = null;
        const record = object(data.latest_token_usage_record);
        const verified =
          record.thread_id === this.id &&
          !!this.turn &&
          record.turn_id === this.turn &&
          !!safeId(record.response_id) &&
          record.response_id === data.compaction_response_id;
        this.compact(data.replacement_history, verified ? object(record.usage) : {});
        break;
      }
    }
  }

  private remember(key: Part, body: string, replacement: boolean) {
    if (!body) return;
    const size = qhTextUnits(body);
    this.parts[key] += size;
    if (!replacement) this.additions[key] += size;
    if (this.list.length >= maxKeys) {
      this.list.splice(0, 1000);
      this.incomplete = true;
    }
    this.list.push({ key: keyOf(key, body), turn: replacement ? "" : this.turn, part: key });
  }

  private tag(name: string, evidence: Tag["evidence"]) {
    this.names.add(name);
    if (this.turn && this.tags.length < 4096)
      this.tags.push({ name, turn: this.turn, at: this.at, evidence });
  }

  private content(data: Row, replacement: boolean) {
    const type = str(data.type);
    const id = safeId(data.call_id);
    if (type === "message") {
      const text = visibleText(data.content);
      const part = messageKind(str(data.role), text);
      if (!part) return;
      this.remember(part, text, replacement);
      if (!replacement) {
        const source = suppliedSource(str(data.role), text);
        if (source) this.observe({ ...source, evidence: "included" });
        if (
          str(data.role) === "user" &&
          text.includes("<qh_large_task>\n") &&
          text.includes("\n</qh_large_task>\n以上为本次在运行端加载的 large-task 技能") &&
          (text.startsWith("<qh_large_task>") ||
            text.includes("\n\n<qh_large_task>") ||
            text.includes("</qh_mode>\n\n<qh_large_task>"))
        )
          this.tag("large-task", "load");
        if (part === "skills") {
          const name = skillId(/<name>\s*([^<]{1,128})<\/name>/.exec(text)?.[1] ?? "");
          if (name) this.tag(name, "load");
        }
        if (part === "rules" || part === "user" || part === "assistant") this.flags.add(part);
      }
    } else if (type === "additional_tools") {
      this.remember("definitions", JSON.stringify(data.tools ?? []), replacement);
      if (!replacement) this.flags.add("definitions");
    } else if (type === "function_call" || type === "custom_tool_call") {
      const body = str(data.arguments) || str(data.input);
      const name = str(data.name);
      if (id && !replacement) {
        if (this.action.size >= 512) this.action.clear();
        this.action.set(id, readAction(name, body));
      }
      this.remember("calls", name + " " + body, replacement);
      if (!replacement) this.flags.add("calls");
    } else if (type === "function_call_output" || type === "custom_tool_call_output") {
      const output = visibleText(data.output);
      const action = replacement ? undefined : this.action.get(id);
      const read = action?.read && readSucceeded(output);
      const skills = read && action ? skillReads(action, output) : [];
      if (read) this.reads++;
      if (!replacement) {
        this.action.delete(id);
        this.flags.add("results");
        if (read && action?.prompt)
          this.observe({ category: "md", label: action.prompt, evidence: "read" });
        for (const name of skills) this.tag(name, "read");
      }
      this.remember(skills.length > 0 ? "skills" : "results", output, replacement);
    }
  }

  private compact(history: unknown, request: Row) {
    if (!Array.isArray(history)) {
      this.incomplete = true;
      this.save("compact", null, null, this.turn, this.model, request);
      this.lastUsed = null;
      return;
    }
    const previous = this.list;
    const previousComplete = !this.incomplete;
    this.list = [];
    this.action.clear();
    this.parts = blank();
    this.parts.system = this.base;
    this.incomplete = false;
    const map = new Map<string, Fingerprint[]>();
    for (const before of previous) {
      let found = map.get(before.key);
      if (!found) {
        found = [];
        map.set(before.key, found);
      }
      found.push(before);
    }
    for (const entry of history) this.content(object(entry), true);
    let kept = 0,
      user = 0,
      assistant = 0,
      tools = 0;
    // A single provider turn can contain several user messages (steering).
    // Do not claim that the original prompt is retained if only a steer remains,
    // or assign indistinguishable repeated text to a particular run.
    const keptRuns = new Set<string>();
    const uncertain = new Set<string>();
    const retained = new Map<string, number>();
    for (const entry of this.list) retained.set(entry.key, (retained.get(entry.key) ?? 0) + 1);
    for (const [key, prior] of map) {
      for (const item of prior) {
        if (!item.turn || item.part !== "user") continue;
        if (prior.length === (retained.get(key) ?? 0) && previousComplete && !this.incomplete)
          keptRuns.add(item.turn);
        else uncertain.add(item.turn);
      }
    }
    for (const run of uncertain) keptRuns.delete(run);
    for (const entry of this.list) {
      const old = map.get(entry.key)?.pop();
      if (old) {
        kept++;
        if (!uncertain.has(old.turn)) entry.turn = old.turn;
      }
      if (entry.part === "user") user++;
      if (entry.part === "assistant") assistant++;
      if (entry.part === "calls" || entry.part === "results") tools++;
    }
    this.save(
      "compact",
      null,
      {
        previous: previous.length,
        kept,
        after: this.list.length,
        user,
        assistant,
        tools,
        keptRuns: [...keptRuns].slice(-64),
      },
      this.turn,
      this.model,
      request,
    );
  }

  private resetDelta() {
    this.flags.clear();
    this.additions = blank();
    this.reads = 0;
    this.names.clear();
  }

  private save(
    kind: QhContextSample["kind"],
    used: number | null,
    history: QhContextSample["history"],
    turn = this.turn,
    model = this.model,
    usage: Row = {},
  ) {
    if (this.points.length >= maxPoints) {
      this.points.splice(0, 1000);
      this.incomplete = true;
    }
    this.points.push({
      turn,
      data: {
        at: this.at,
        runId: null,
        model,
        kind,
        used,
        capacity: this.window,
        previous: this.lastUsed,
        input: qhCount(usage.input_tokens),
        cached: qhCount(usage.cached_input_tokens),
        output: qhCount(usage.output_tokens),
        parts: { ...this.parts },
        additions: { ...this.additions },
        skills: [...this.names].slice(0, 24),
        reads: this.reads,
        steps: [...this.flags],
        history,
        incomplete: this.incomplete,
      },
    });
    if (used !== null) this.lastUsed = used;
    this.resetDelta();
  }
}
