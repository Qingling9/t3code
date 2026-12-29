// oxlint-disable effecttsgo/node-builtin-import -- bounded UTF-8 reads and append-only handles protect existing project files.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { QhGuideReview } from "@t3tools/contracts/orchestrationV2";
import { qhObject, qhPreview } from "./QhInstructions.ts";

const name = "项目.md";
const maximumBytes = 1024 * 1024;
const busy = new Set<string>();
export const qhGuideUnavailable: QhGuideReview = {
  status: "unavailable",
  path: "",
  revision: "",
  exists: false,
};

function validDirectory(path: string) {
  return (
    NodePath.isAbsolute(path) &&
    !/^[\\/]{2}/.test(path) &&
    !/[\u0000-\u001f]/.test(path) &&
    NodePath.resolve(path) !== NodePath.parse(NodePath.resolve(path)).root
  );
}
async function inspect(root: string, leaf: string, limit: number) {
  if (!validDirectory(root)) throw new Error("Invalid root");
  const real = await NodeFSP.realpath(root);
  const path = NodePath.join(root, leaf);
  const meta = await NodeFSP.lstat(path).catch((error: unknown) => {
    if (qhObject(error).code === "ENOENT") return null;
    throw error;
  });
  if (!meta) return null;
  if (
    !meta.isFile() ||
    meta.nlink !== 1 ||
    meta.size > limit ||
    NodePath.relative(real, await NodeFSP.realpath(path)) !== leaf
  )
    throw new Error("Unsafe target");
  const file = await NodeFSP.open(path, "r");
  try {
    const opened = await file.stat();
    if (
      !opened.isFile() ||
      opened.dev !== meta.dev ||
      opened.ino !== meta.ino ||
      opened.nlink !== 1
    )
      throw new Error("Changed file");
    const buffer = Buffer.alloc(meta.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== meta.size) throw new Error("Changed length");
    const bytes = buffer.subarray(0, bytesRead);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Binary file");
    return { meta, bytes, text };
  } finally {
    await file.close();
  }
}

// Mirror "View 项目.md": the registered workspace wins, followed only by a host mapping.
// An unreadable or malformed mapping is not permission to silently create a second guide.
export async function qhGuideRoot(workspace: string, stateDir: string) {
  if (await inspect(workspace, name, maximumBytes)) return workspace;
  const file = await inspect(stateDir, "qh-project-guides.json", 65536);
  if (!file) return workspace;
  const rows: unknown = JSON.parse(file.text);
  if (!Array.isArray(rows)) throw new Error("Invalid mapping");
  const matches = rows
    .map(qhObject)
    .filter(
      (r) =>
        typeof r.workspaceRoot === "string" &&
        validDirectory(r.workspaceRoot) &&
        !NodePath.relative(r.workspaceRoot, workspace),
    );
  if (!matches.length) return workspace;
  const root = matches[0]?.guideRoot;
  if (matches.length !== 1 || typeof root !== "string" || !validDirectory(root))
    throw new Error("Invalid mapping");
  return root;
}

function key(text: string) {
  return text
    .normalize("NFKC")
    .trim()
    .replace(/^[-*+•]\s+/, "")
    .replace(/[\s。.!！]+$/gu, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}
export async function reviewQhGuide(input: {
  readonly workspace: string;
  readonly stateDir: string;
  readonly text: string;
  readonly expectedRevision?: string | undefined;
}): Promise<QhGuideReview> {
  const value = input.text.trim();
  if (
    !key(value) ||
    value.length > 320 ||
    /[\r\n\u0000-\u001f\u2028\u2029]/u.test(value) ||
    qhPreview(value) !== value
  )
    return qhGuideUnavailable;
  try {
    const root = await qhGuideRoot(input.workspace, input.stateDir);
    const path = NodePath.join(root, name);
    const identity = NodePath.join(await NodeFSP.realpath(root), name).toLowerCase();
    if (busy.has(identity)) return { ...qhGuideUnavailable, status: "changed" };
    busy.add(identity);
    try {
      const source = await inspect(root, name, maximumBytes);
      const original = source?.text ?? "";
      const revision = NodeCrypto.createHash("sha256")
        .update(identity)
        .update("\n")
        .update(source ? "file" : "missing")
        .update(source?.bytes ?? "")
        .digest("hex");
      const base = { path, revision, exists: !!source };
      if (original.split(/\r?\n/).some((line) => key(line) === key(value)))
        return { ...base, status: "exists" };
      if (input.expectedRevision === undefined) return { ...base, status: "preview" };
      if (revision !== input.expectedRevision) return { ...base, status: "changed" };
      const ending = original.includes("\r\n") ? "\r\n" : "\n";
      const addition = (original && !original.endsWith("\n") ? ending : "") + "- " + value + ending;
      // Existing files are never truncated, replaced or re-created. A new one must still
      // be absent at the actual open, even if another editor saved it after the preview.
      const file = await NodeFSP.open(
        path,
        source ? NodeFS.constants.O_RDWR | NodeFS.constants.O_APPEND : "wx",
        0o600,
      );
      try {
        if (source) {
          const meta = await file.stat();
          if (
            !meta.isFile() ||
            meta.ino !== source.meta.ino ||
            meta.dev !== source.meta.dev ||
            meta.nlink !== 1 ||
            meta.size !== source.meta.size ||
            meta.mtimeMs !== source.meta.mtimeMs
          )
            return { ...base, status: "changed" };
          const compare = Buffer.alloc(source.bytes.length + 1);
          const { bytesRead } = await file.read(compare, 0, compare.length, 0);
          if (
            bytesRead !== source.bytes.length ||
            !compare.subarray(0, bytesRead).equals(source.bytes)
          )
            return { ...base, status: "changed" };
        }
        const bytes = Buffer.from(addition);
        const result = await file.write(bytes, 0, bytes.length, source?.bytes.length ?? 0);
        if (result.bytesWritten !== bytes.length) throw new Error("Incomplete write");
        await file.sync();
      } finally {
        await file.close();
      }
      const saved = await inspect(root, name, maximumBytes + 2048);
      if (saved?.text !== original + addition) return { ...base, status: "changed" };
      return { ...base, exists: true, status: "saved" };
    } finally {
      busy.delete(identity);
    }
  } catch (error) {
    return qhObject(error).code === "EEXIST"
      ? { ...qhGuideUnavailable, status: "changed" }
      : qhGuideUnavailable;
  }
}
