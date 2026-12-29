// oxlint-disable effecttsgo/node-builtin-import -- Node computes digests over the exact release bytes.
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";

export const sections = [
  { file: "AGENTS.md", heading: "## 青凌模式" },
  { file: "continuity.md", heading: "## 更新与接续" },
  { file: "continuity.md", heading: "## 青凌模式在 QH 的原话核对" },
] as const;

export const targets = ["AGENTS.md", "continuity.md"] as const;
export type Target = (typeof targets)[number];
export type Failure = "invalid" | "unsafe" | "repair" | "offline" | "access" | "cli";
export class RuleError extends Schema.TaggedError<RuleError>()("QhRuleError", {
  reason: Schema.Literals(["invalid", "unsafe", "repair", "offline", "access", "cli"]),
}) {}
export const isRuleError = Schema.is(RuleError);
export function requireRule(ok: unknown, reason: Failure = "invalid"): asserts ok {
  if (!ok) throw new RuleError({ reason: reason });
}
export function sha(data: Uint8Array | string) {
  return NodeCrypto.createHash("sha256").update(data).digest("hex");
}
export function record(value: unknown): Record<string, unknown> {
  requireRule(!!value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
export function versionOf(v: unknown): string {
  requireRule(typeof v === "string" && /^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(v));
  return v;
}
export function verifyForward(next: string, old: string) {
  const incoming = versionOf(next).split(".").map(Number);
  const previous = versionOf(old).split(".").map(Number);
  requireRule((incoming.map((x, i) => x - previous[i]!).find((x) => x !== 0) ?? 0) >= 0);
}
export function digestOf(d: unknown) {
  requireRule(typeof d === "string" && /^[a-f0-9]{64}$/.test(d));
  return d;
}
export function decodeUtf8(data: Uint8Array) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
}
export function decodeJson(data: Uint8Array) {
  try {
    return record(JSON.parse(decodeUtf8(data)) as unknown);
  } catch {
    throw new RuleError({ reason: "invalid" });
  }
}
export interface RuleRevision {
  version: string;
  digest: string;
  hashes: readonly string[];
}
export interface RulePackage extends RuleRevision {
  markdown: readonly string[];
}
export function verifyPackage(data: Uint8Array, version: string, digest: string): RulePackage {
  requireRule(data.length > 0 && data.length <= 262144 && sha(data) === digestOf(digest));
  const body = decodeJson(data);
  requireRule(
    body.schemaVersion === 1 &&
      body.version === versionOf(version) &&
      Object.keys(body).length === 3,
  );
  requireRule(Array.isArray(body.sections) && body.sections.length === sections.length);
  const entries = body.sections.map(record);
  const markdown = sections.map(({ file, heading }) => {
    const entry = entries.find((row) => row.file === file && row.heading === heading);
    requireRule(entry && Object.keys(entry).length === 4);
    const text = entry.markdown;
    requireRule(
      typeof text === "string" &&
        text.startsWith(heading + "\n") &&
        text.endsWith("\n") &&
        !text.endsWith("\n\n") &&
        !/[\r\u0000\ufeff]/.test(text) &&
        sha(text) === entry.sha256,
    );
    const rest = text.slice(heading.length + 1);
    requireRule(rest.trim().length > 0 && !/^ {0,3}#{1,2}(?:\s|$)/m.test(rest));
    return text;
  });
  return { version, digest, markdown, hashes: markdown.map(sha) };
}

// Keep local heading boundaries, line endings, comments and intervening empty
// lines byte-for-byte. Ambiguous headings are never a license to replace text.
function blocks(text: string) {
  const all = [...text.matchAll(/^ {0,3}#{1,2}(?=[ \t]|$)[^\r\n]*/gm)];
  return all.map((match, index) => {
    const start = match.index;
    const end = all[index + 1]?.index ?? text.length;
    const raw = text.slice(start, end);
    const inner = raw.replace(/(?:\r?\n)+$/, "");
    return {
      start,
      end: start + inner.length,
      heading: match[0]
        .trim()
        .replace(/[ \t]+#+$/, "")
        .replace(/^##[ \t]+/, "## "),
      value: inner.replaceAll("\r\n", "\n") + "\n",
    };
  });
}
export function planRules(
  files: Record<Target, string>,
  pack: RulePackage,
  previous: RuleRevision | null,
) {
  if (previous) {
    verifyForward(pack.version, previous.version);
    if (pack.version === previous.version)
      requireRule(
        pack.digest === previous.digest &&
          sections.every((_, i) => pack.hashes[i] === previous.hashes[i]),
      );
  }
  const output = { ...files };
  const conflicts: string[] = [];
  for (const file of targets) {
    const original = files[file];
    const prefix = original.startsWith("\uFEFF") ? "\uFEFF" : "";
    let body = original.slice(prefix.length);
    requireRule(!/\r(?!\n)|\0/.test(body), "unsafe");
    const eol = body.includes("\r\n") ? "\r\n" : "\n";
    function append(value: string) {
      body +=
        (body === "" || body.endsWith(eol + eol) ? "" : body.endsWith(eol) ? eol : eol + eol) +
        value +
        eol;
    }
    for (const [i, item] of sections.entries()) {
      if (item.file !== file) continue;
      const found = blocks(body).filter((h) => h.heading === item.heading);
      const row = found[0];
      const current = row ? sha(row.value) : null;
      if (
        found.length > 1 ||
        (current !== pack.hashes[i] && (previous ? current !== previous.hashes[i] : !!row))
      ) {
        conflicts.push(item.heading.slice(3));
        continue;
      }
      if (current === pack.hashes[i]) continue;
      const insert = pack.markdown[i]!.slice(0, -1).replaceAll("\n", eol);
      if (!row) append(insert);
      else body = body.slice(0, row.start) + insert + body.slice(row.end);
    }
    if (file === "AGENTS.md") {
      const mode = blocks(body).find((row) => row.heading === sections[0].heading);
      const local = mode ? body.slice(0, mode.start) + body.slice(mode.end) : body;
      if (!/\bcontinuity\.md\b/i.test(local)) {
        const link = "更新要求、提示词、技能或压缩接续时按需读取 ~/.codex/continuity.md。";
        const at = mode?.start ?? 0;
        body = body.slice(0, at) + link + eol + eol + body.slice(at);
      }
    }
    output[file] = prefix + body;
  }
  return { files: conflicts.length ? files : output, conflicts };
}
