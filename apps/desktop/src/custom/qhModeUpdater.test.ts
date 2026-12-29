// oxlint-disable effecttsgo/node-builtin-import -- Use real local hard links and crash journal files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { describe, it, expect } from "vite-plus/test";
import {
  planRules,
  RuleError,
  sections,
  sha,
  verifyPackage,
  verifyForward,
} from "./qhModePackage.ts";
import { currentRevision, installRules, ruleLocation, recoverRules } from "./qhModeFiles.ts";
import { makeRuleUpdater, type ReadGithub } from "./qhModeUpdater.ts";

function fixture(version: string) {
  const data = sections.map(({ file, heading }, i) => {
    const markdown = heading + "\nExample " + i + " " + version + "\n";
    return { file, heading, markdown, sha256: sha(markdown) };
  });
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, version, sections: data }));
  return { bytes, data, pkg: verifyPackage(bytes, version, sha(bytes)) };
}
async function temp(run: (dir: string) => Promise<void>) {
  const dir = await NodeFSP.mkdtemp(
    NodePath.join(await NodeFSP.realpath(NodeOS.tmpdir()), "qh-rules-"),
  );
  try {
    await run(dir);
  } finally {
    await NodeFSP.rm(dir, { force: true, recursive: true });
  }
}
describe("Private mode release", () => {
  it("rejects an extra/repeated section, changed bytes, changed tag, boundary injection, malformed digest, downgrade and same-version replacement", () => {
    const { bytes, data, pkg } = fixture("1.10.2");
    const attack = data[0]!.markdown + "## Extra\nx\n";
    for (const v of [
      [...data, data[0]],
      [data[0], data[0], data[2]],
      data.slice(1),
      [{ ...data[0], sha256: "a".repeat(64) }, ...data.slice(1)],
      [{ ...data[0], markdown: attack, sha256: sha(attack) }, ...data.slice(1)],
    ]) {
      const candidate = Buffer.from(
        JSON.stringify({ schemaVersion: 1, version: "1.10.2", sections: v }),
      );
      expect(() => verifyPackage(candidate, "1.10.2", sha(candidate))).toThrow();
    }
    expect(() => verifyPackage(bytes, "1.10.1", sha(bytes))).toThrow();
    expect(() => verifyPackage(bytes, "1.10.2", "0".repeat(64))).toThrow();
    expect(() => verifyForward("1.9.9", "1.10.2")).toThrow();
    expect(() => verifyForward("1.11.0", "1.10.9")).not.toThrow();
    expect(() =>
      planRules({ "AGENTS.md": "", "continuity.md": "" }, pkg, { ...pkg, digest: "0".repeat(64) }),
    ).toThrow();
  });
  it("no changes on first-run or subsequent local differences, duplicate heading or a deleted section", () => {
    const first = fixture("1.0.0").pkg;
    const second = fixture("1.1.0").pkg;
    const files = planRules({ "AGENTS.md": "# A\n", "continuity.md": "# C\n" }, first, null).files;
    expect(files["AGENTS.md"].match(/continuity\.md/g)).toHaveLength(1);
    for (const agents of [files["AGENTS.md"] + "Local\n", files["AGENTS.md"] + first.markdown[0]]) {
      const differing = { ...files, "AGENTS.md": agents };
      for (const prev of [first, null]) {
        const result = planRules(differing, second, prev);
        expect(result.conflicts).toContain(sections[0].heading.slice(3));
        expect(result.files).toBe(differing);
      }
    }
    expect(planRules({ ...files, "continuity.md": "" }, second, first).conflicts).toHaveLength(2);
  });
  it("retains BOM, CRLF, local headings, original hard links and exact backups. No rewrite on recheck", () =>
    temp(async (dir) => {
      const location = await ruleLocation(dir, dir);
      const a = NodePath.join(dir, "AGENTS.md");
      const b = NodePath.join(dir, "continuity.md");
      const gemini = NodePath.join(dir, "mirror.md");
      const before = "\ufeff# Local\r\nKeep  \r\nUse continuity.md\r\n\r\n";
      const tail = "\r\n## Local only\r\nKeep this too\n";
      const first = fixture("1.0.0").pkg;
      const second = fixture("2.0.1").pkg;
      const orig = before + first.markdown[0]!.replaceAll("\n", "\r\n") + tail;
      await NodeFSP.writeFile(a, orig);
      await NodeFSP.link(a, gemini);
      await NodeFSP.writeFile(b, first.markdown.slice(1).join("\n") + tail);
      const original = await NodeFSP.stat(a, { bigint: true });
      expect((await installRules(location, first, null)).changed).toBe(false);
      const prior = await currentRevision(location.directory);
      expect(prior?.version).toBe("1.0.0");
      expect((await NodeFSP.stat(a, { bigint: true })).mtimeNs).toBe(original.mtimeNs);
      expect((await installRules(location, second, prior)).changed).toBe(true);
      expect(await NodeFSP.readFile(gemini, "utf8")).toBe(
        before + second.markdown[0]!.replaceAll("\n", "\r\n") + tail,
      );
      expect((await NodeFSP.stat(a, { bigint: true })).ino).toBe(original.ino);
      expect((await NodeFSP.readFile(b, "utf8")).endsWith(tail)).toBe(true);
      const saved = await currentRevision(location.directory);
      const backup = NodePath.join(
        location.directory,
        "backups",
        String(saved?.transaction),
        "AGENTS.md",
      );
      expect(await NodeFSP.readFile(backup, "utf8")).toBe(orig);
      expect((await installRules(location, second, saved)).changed).toBe(false);
      expect(await NodeFSP.readdir(NodePath.dirname(NodePath.dirname(backup)))).toHaveLength(1);
    }));
  it("recovers the exact pre-update file when interrupted before commit, leaving a later user edit alone", () =>
    temp(async (dir) => {
      const location = await ruleLocation(dir, dir);
      const name = "04c4e50f-f760-4ef4-a6df-bc020f86db79";
      const snapshots = NodePath.join(location.directory, "backups", name);
      await NodeFSP.mkdir(snapshots, { recursive: true });
      const file = "AGENTS.md";
      const target = NodePath.join(dir, file);
      await NodeFSP.writeFile(NodePath.join(snapshots, file), "old");
      await NodeFSP.writeFile(target, "after");
      const s = await NodeFSP.stat(target, { bigint: true });
      const journal = JSON.stringify({
        name,
        changes: [
          {
            file,
            identity: String(s.dev) + "-" + String(s.ino),
            before: sha("old"),
            after: sha("after"),
          },
        ],
      });
      const path = NodePath.join(location.directory, "pending.json");
      await NodeFSP.writeFile(path, journal);
      await recoverRules(location);
      expect(await NodeFSP.readFile(target, "utf8")).toBe("old");
      await NodeFSP.writeFile(path, journal);
      await NodeFSP.writeFile(target, "local");
      await expect(recoverRules(location)).rejects.toMatchObject({ reason: "repair" });
      expect(await NodeFSP.readFile(target, "utf8")).toBe("local");
    }));
  it("opts in explicitly, pins the private repository, coalesces checks, retries offline and never returns text over IPC", () =>
    temp(async (dir) => {
      const { bytes } = fixture("1.0.0");
      const routes: string[] = [];
      let online = true;
      let id = 44;
      const read: ReadGithub = async (route, binary) => {
        routes.push(route);
        if (!online) throw new RuleError({ reason: "offline" });
        if (binary && route === "repos/reader/qingling-mode/releases/assets/12") return bytes;
        if (route === "user") return Buffer.from('{"login":"reader"}');
        if (route === "repos/reader/qingling-mode")
          return Buffer.from(
            JSON.stringify({ private: true, full_name: "reader/qingling-mode", id }),
          );
        if (route.endsWith("/releases/latest"))
          return Buffer.from(
            JSON.stringify({
              tag_name: "v1.0.0",
              draft: false,
              prerelease: false,
              assets: [
                {
                  state: "uploaded",
                  id: 12,
                  name: "qingling-mode-1.0.0.json",
                  size: bytes.length,
                  digest: "sha256:" + sha(bytes),
                },
              ],
            }),
          );
        throw new RuleError({ reason: "access" });
      };
      let ms = 0;
      const output: unknown[] = [];
      const create = () =>
        makeRuleUpdater(
          dir,
          dir,
          read,
          () => ms,
          (state) => output.push(state),
        );
      const updater = create();
      expect((await updater.run("timer")).phase).toBe("off");
      expect(routes).toHaveLength(0);
      const active = updater.run("enable");
      expect(updater.run("check")).toBe(active);
      expect((await active).phase).toBe("applied");
      const run = create();
      online = false;
      expect((await run.run("timer")).phase).toBe("offline");
      online = true;
      expect((await run.run("retry")).phase).toBe("current");
      id++;
      expect((await run.run("timer")).phase).toBe("current");
      ms += 6 * 3600 * 1000;
      expect((await run.run("timer")).phase).toBe("access");
      expect((await run.run("pause")).phase).toBe("off");
      expect((await create().run("timer")).phase).toBe("off");
      expect(JSON.stringify(output)).not.toMatch(/Example|reader|sha256/i);
    }));
});
