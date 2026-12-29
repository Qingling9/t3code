// oxlint-disable effecttsgo/node-builtin-import -- positional reads, descriptor identity checks and streaming digests with explicit event-loop yields.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeTimersPromises from "node:timers/promises";
import { QhRollout } from "./QhRollout.ts";

// Read only a native id resolved from this thread's trusted provider records.
// No index sqlite access, arbitrary path RPC, tree walk, raw log cache or watcher.
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fileName = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-/;
const maxLine = 8 * 1024 * 1024;
const block = 256 * 1024;
const budget = 8 * 1024 * 1024;
const markSize = 128;
const ttl = 10 * 60 * 1000;
interface Entry {
  data: QhRollout;
  pos: number;
  skip: boolean;
  mark: string;
  key: string;
  touched: number;
  recentSize: number;
  recentTime: number;
}
export interface QhReadResult {
  ledger: QhRollout;
  pending: boolean;
  bytes: number;
}

const entries = new Map<string, Entry>();
const reads = new Map<string, Promise<QhReadResult | null>>();

function dates(id: string) {
  const stamp = Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
  const result = new Set<string>();
  for (const offset of [0, -1, 1]) {
    // oxlint-disable-next-line effecttsgo/global-date -- convert the UUID timestamp to a UTC directory, never read the system date here.
    const date = new Date(stamp + offset * 86_400_000);
    if (!Number.isFinite(date.getTime())) continue;
    result.add(date.toISOString().slice(0, 10).replaceAll("-", NodePath.sep));
  }
  return [...result].map((day) => NodePath.join("sessions", day)).concat("archived_sessions");
}

async function findRollout(home: string, id: string) {
  if (!uuid.test(id) || !NodePath.isAbsolute(home) || /^[\\/]{2}/.test(home)) return null;
  const base = await NodeFSP.realpath(home);
  for (const folder of dates(id)) {
    const dir = NodePath.join(base, folder);
    const real = await NodeFSP.realpath(dir).catch(() => null);
    if (!real || NodePath.relative(base, real) !== folder) continue;
    const contents = await NodeFSP.readdir(dir, { withFileTypes: true });
    const names = contents.filter((f) => {
      if (
        !f.isFile() ||
        !fileName.test(f.name) ||
        f.name.slice(28, 64) !== id ||
        !f.name.endsWith(".jsonl")
      )
        return false;
      const suffix = f.name.slice(64, -6);
      return suffix === "" || (suffix.startsWith("-") && uuid.test(suffix.slice(1)));
    });
    if (!names.length) continue;
    if (names.length !== 1) return null;
    const target = NodePath.join(dir, names[0]!.name);
    const stat = await NodeFSP.lstat(target);
    if (
      !stat.isFile() ||
      stat.nlink > 1 ||
      NodePath.relative(base, await NodeFSP.realpath(target)) !==
        NodePath.join(folder, names[0]!.name)
    )
      return null;
    return { target, stat };
  }
  return null;
}

async function fingerprint(handle: NodeFSP.FileHandle, pos: number) {
  if (pos === 0) return "";
  const buffer = Buffer.alloc(Math.min(markSize, pos));
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, pos - buffer.length);
  return bytesRead === buffer.length
    ? NodeCrypto.createHash("sha256").update(buffer).digest("hex")
    : "changed";
}

async function refresh(home: string, id: string, index: string): Promise<QhReadResult | null> {
  const file = await findRollout(home, id);
  if (!file) {
    entries.delete(index);
    return null;
  }
  const handle = await NodeFSP.open(file.target, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== file.stat.ino || stat.dev !== file.stat.dev) return null;
    const key = [file.target, stat.dev, stat.ino, stat.birthtimeMs].join(":");
    let entry = entries.get(index);
    if (
      !entry ||
      entry.key !== key ||
      stat.size < entry.pos ||
      stat.size < entry.recentSize ||
      (stat.size === entry.recentSize && entry.recentTime !== stat.mtimeMs) ||
      entry.mark !== (await fingerprint(handle, entry.pos))
    ) {
      entry = {
        data: new QhRollout(id),
        pos: 0,
        skip: false,
        mark: "",
        key,
        touched: performance.now(),
        recentSize: -1,
        recentTime: -1,
      };
    }
    entry.touched = performance.now();
    let bytes = 0;
    let cursor = entry.pos;
    const buffer = Buffer.allocUnsafe(Math.min(block, Math.max(0, stat.size - cursor)));
    let fragments: Buffer[] = [];
    let length = 0;
    // Stop at a whole line. A partial final line is retried after the next append.
    while (cursor < stat.size && (bytes < budget || length > 0)) {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, stat.size - cursor),
        cursor,
      );
      if (!bytesRead) break;
      bytes += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      let offset = 0;
      while (offset < chunk.length) {
        const newline = chunk.indexOf(10, offset);
        const part = chunk.subarray(offset, newline === -1 ? chunk.length : newline);
        if (!entry.skip && length + part.length > maxLine) {
          entry.data.skip();
          fragments = [];
          length = 0;
          entry.skip = true;
        }
        if (newline === -1) {
          if (entry.skip) entry.pos = cursor + bytesRead;
          else {
            fragments.push(Buffer.from(part));
            length += part.length;
          }
          break;
        }
        if (!entry.skip && length + part.length > 0) {
          const line = length ? Buffer.concat([...fragments, part]) : part;
          entry.data.push(line.toString("utf8"));
        }
        entry.skip = false;
        fragments = [];
        length = 0;
        offset = newline + 1;
        entry.pos = cursor + offset;
      }
      cursor += bytesRead;
      if (cursor < stat.size) await NodeTimersPromises.setImmediate();
    }
    if (!entry.data.validated) return null;
    const after = await handle.stat();
    if (after.size < stat.size || (after.size === stat.size && after.mtimeMs !== stat.mtimeMs)) {
      entries.delete(index);
      return null;
    }
    entry.mark = await fingerprint(handle, entry.pos);
    entry.recentSize = stat.size;
    entry.recentTime = stat.mtimeMs;
    entries.delete(index);
    entries.set(index, entry);
    for (const [k, v] of entries)
      if (entries.size > 8 || performance.now() - v.touched > ttl) entries.delete(k);
    return { ledger: entry.data, pending: cursor < stat.size, bytes };
  } finally {
    await handle.close();
  }
}

export function readQhRollout(home: string, id: string): Promise<QhReadResult | null> {
  const index = home + "\n" + id;
  const existing = reads.get(index);
  if (existing) return existing;
  const result = refresh(home, id, index)
    .catch(() => {
      entries.delete(index);
      return null;
    })
    .finally(() => reads.delete(index));
  reads.set(index, result);
  return result;
}
