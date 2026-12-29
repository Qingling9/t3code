// oxlint-disable effecttsgo/node-builtin-import -- Hard-link identity, durable writes and rollback need native handles.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  decodeJson,
  decodeUtf8,
  digestOf,
  planRules,
  record,
  requireRule,
  RuleError,
  sections,
  sha,
  targets,
  versionOf,
  type RuleRevision,
  type RulePackage,
  type Target,
} from "./qhModePackage.ts";

type Location = { directory: string; codex: string };
type Entry = { content: Buffer; identity: string | null };
type Change = { file: Target; identity: string | null; before: string; after: string };
const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";

async function realDirectory(dir: string) {
  const root = NodePath.parse(dir).root;
  requireRule(NodePath.isAbsolute(dir) && NodePath.resolve(dir) === dir, "unsafe");
  let current = root;
  for (const part of dir.slice(root.length).split(NodePath.sep).filter(Boolean)) {
    current = NodePath.join(current, part);
    const stat = await NodeFSP.lstat(current);
    requireRule(stat.isDirectory() && !stat.isSymbolicLink(), "unsafe");
  }
}
async function childDirectory(dir: string, name: string) {
  const dst = NodePath.join(dir, name);
  try {
    await NodeFSP.mkdir(dst, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") throw err;
  }
  await realDirectory(dst);
  return dst;
}
function inode(stat: { dev: bigint; ino: bigint }) {
  return String(stat.dev) + "-" + String(stat.ino);
}
async function snapshot(file: string): Promise<Entry> {
  const info = await NodeFSP.lstat(file, { bigint: true }).catch((err: unknown) => {
    if (missing(err)) return null;
    throw err;
  });
  if (!info) return { identity: null, content: Buffer.alloc(0) };
  requireRule(info.isFile() && info.size <= 2_097_152n, "unsafe");
  const handle = await NodeFSP.open(file, "r");
  try {
    const opened = await handle.stat({ bigint: true });
    requireRule(inode(opened) === inode(info) && opened.isFile(), "unsafe");
    const content = await handle.readFile();
    requireRule(BigInt(content.length) === info.size, "unsafe");
    return { identity: inode(info), content };
  } finally {
    await handle.close();
  }
}
async function writeExclusive(path: string, content: Buffer) {
  await NodeFSP.writeFile(path, content, { flag: "wx", mode: 0o600, flush: true });
  requireRule((await snapshot(path)).content.equals(content), "unsafe");
}
async function atomicJson(path: string, value: unknown) {
  const temporary = path + "." + NodeCrypto.randomUUID() + ".tmp";
  await writeExclusive(temporary, Buffer.from(JSON.stringify(value)));
  await NodeFSP.rename(temporary, path);
}
export async function readLocal(
  directory: string,
  file: "source.json" | "version.json" | "pending.json",
) {
  await realDirectory(directory);
  const entry = await snapshot(NodePath.join(directory, file));
  return entry.identity === null ? null : decodeJson(entry.content);
}
export async function ruleLocation(stateDir: string, codex: string): Promise<Location> {
  await realDirectory(stateDir);
  await realDirectory(codex);
  return { directory: await childDirectory(stateDir, "qh-mode"), codex };
}
export async function setSource(
  directory: string,
  source: { repo: string; id: number; enabled: boolean },
) {
  await realDirectory(directory);
  await atomicJson(NodePath.join(directory, "source.json"), source);
}
export async function currentRevision(directory: string) {
  const saved = await readLocal(directory, "version.json");
  if (!saved) return null;
  requireRule(Array.isArray(saved.hashes) && saved.hashes.length === sections.length);
  return {
    version: versionOf(saved.version),
    digest: digestOf(saved.digest),
    hashes: saved.hashes.map(digestOf),
    transaction: saved.transaction,
  };
}
async function writeLinked(path: string, prior: Entry, next: Buffer) {
  // Never rename over a live Markdown file. Both Gemini and Codex may own
  // names for this inode. Recheck the pinned handle immediately before writing.
  const handle = await NodeFSP.open(path, prior.identity === null ? "wx+" : "r+", 0o600);
  try {
    const stat = await handle.stat({ bigint: true });
    requireRule(
      stat.isFile() &&
        (prior.identity === null || inode(stat) === prior.identity) &&
        inode(await NodeFSP.lstat(path, { bigint: true })) === inode(stat) &&
        (await handle.readFile()).equals(prior.content),
      "unsafe",
    );
    async function write(payload: Buffer) {
      let offset = 0;
      while (offset < payload.length) {
        const { bytesWritten } = await handle.write(
          payload,
          offset,
          payload.length - offset,
          offset,
        );
        requireRule(bytesWritten > 0, "unsafe");
        offset += bytesWritten;
      }
      await handle.truncate(payload.length);
      await handle.sync();
    }
    try {
      await write(next);
      const fresh = await snapshot(path);
      requireRule(fresh.identity === inode(stat) && fresh.content.equals(next), "unsafe");
    } catch (err) {
      await write(prior.content);
      throw err;
    }
  } finally {
    await handle.close();
  }
}
function changeFrom(raw: unknown): Change {
  const v = record(raw);
  requireRule(v.file === "AGENTS.md" || v.file === "continuity.md", "repair");
  requireRule(
    v.identity === null || (typeof v.identity === "string" && /^\d+-\d+$/.test(v.identity)),
    "repair",
  );
  return {
    file: v.file,
    identity: v.identity,
    before: digestOf(v.before),
    after: digestOf(v.after),
  };
}
export async function recoverRules(location: Location) {
  const { directory, codex } = location;
  const pending = await readLocal(directory, "pending.json");
  if (!pending) return;
  try {
    await realDirectory(codex);
    requireRule(typeof pending.name === "string" && /^[0-9a-f-]{36}$/.test(pending.name));
    requireRule(Array.isArray(pending.changes) && pending.changes.length <= targets.length);
    const changes = pending.changes.map(changeFrom);
    if ((await currentRevision(directory))?.transaction !== pending.name) {
      const backup = NodePath.join(directory, "backups", pending.name);
      await realDirectory(backup);
      let needsHelp = false;
      for (const item of changes.toReversed()) {
        const path = NodePath.join(codex, item.file);
        const now = await snapshot(path);
        if (item.identity === now.identity && sha(now.content) === item.before) continue;
        if (
          (item.identity !== null && item.identity !== now.identity) ||
          (sha(now.content) !== item.after && !(item.identity === null && now.content.length === 0))
        ) {
          // A third party edited the file after the crash. Never undo that edit.
          needsHelp = true;
          continue;
        }
        if (item.identity === null) {
          if (now.identity) await NodeFSP.unlink(path);
        } else {
          const saved = await snapshot(NodePath.join(backup, item.file));
          requireRule(saved.identity !== null && sha(saved.content) === item.before);
          await writeLinked(path, now, saved.content);
        }
      }
      requireRule(!needsHelp, "repair");
    }
    await NodeFSP.unlink(NodePath.join(directory, "pending.json"));
  } catch {
    throw new RuleError({ reason: "repair" });
  }
}

export async function installRules(
  location: Location,
  pack: RulePackage,
  previous: RuleRevision | null,
) {
  const { directory, codex } = location;
  await realDirectory(codex);
  await realDirectory(directory);
  const before = {
    "AGENTS.md": await snapshot(NodePath.join(codex, "AGENTS.md")),
    "continuity.md": await snapshot(NodePath.join(codex, "continuity.md")),
  };
  requireRule(
    before["AGENTS.md"].identity === null ||
      before["AGENTS.md"].identity !== before["continuity.md"].identity,
    "unsafe",
  );
  const plan = planRules(
    {
      "AGENTS.md": decodeUtf8(before["AGENTS.md"].content),
      "continuity.md": decodeUtf8(before["continuity.md"].content),
    },
    pack,
    previous,
  );
  if (plan.conflicts.length) return { changed: false, conflicts: plan.conflicts };
  const changes: Change[] = [];
  for (const file of targets) {
    const original = before[file];
    const after = sha(plan.files[file]);
    if (after !== sha(original.content)) {
      changes.push({ file, identity: original.identity, before: sha(original.content), after });
    }
  }
  if (!changes.length && previous?.version === pack.version)
    return { changed: false, conflicts: [] };
  const name = NodeCrypto.randomUUID();
  if (changes.length) {
    const backups = await childDirectory(directory, "backups");
    const backup = await childDirectory(backups, name);
    for (const { file, identity } of changes) {
      if (identity !== null)
        await writeExclusive(NodePath.join(backup, file), before[file].content);
    }
    await writeExclusive(
      NodePath.join(directory, "pending.json"),
      Buffer.from(JSON.stringify({ name, changes })),
    );
  }
  try {
    for (const { file } of changes) {
      await writeLinked(NodePath.join(codex, file), before[file], Buffer.from(plan.files[file]));
    }
    for (const file of targets) {
      const now = await snapshot(NodePath.join(codex, file));
      requireRule(
        now.content.equals(Buffer.from(plan.files[file])) &&
          (before[file].identity === null || before[file].identity === now.identity),
        "unsafe",
      );
    }
    await atomicJson(NodePath.join(directory, "version.json"), {
      transaction: name,
      version: pack.version,
      digest: pack.digest,
      hashes: pack.hashes,
    });
  } finally {
    if (changes.length) await recoverRules(location);
  }
  return { changed: changes.length > 0, conflicts: [] };
}
