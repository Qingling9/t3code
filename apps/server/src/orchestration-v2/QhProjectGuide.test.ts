import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { reviewQhGuide } from "./QhProjectGuide.ts";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "qh-guide-" });
  const workspace = path.join(stateDir, "workspace");
  const docs = path.join(stateDir, "docs");
  yield* fs.makeDirectory(workspace);
  yield* fs.makeDirectory(docs);
  const file = path.join(workspace, "项目.md");
  const mapped = path.join(docs, "项目.md");
  const config = path.join(stateDir, "qh-project-guides.json");
  const check = (expectedRevision?: string, text = "以后导出都按日期命名。") =>
    Effect.promise(() => reviewQhGuide({ stateDir, workspace, text, expectedRevision }));
  return { fs, config, workspace, docs, file, mapped, check };
});
it.effect(
  "does nothing until approval, preserves existing bytes, deduplicates and checks concurrent changes",
  () =>
    Effect.gen(function* () {
      const { fs, file, check } = yield* fixture;
      const header = "\uFEFF# Project\r\n- Keep this line";
      yield* fs.writeFileString(file, header);
      const snapshot = yield* check();
      expect(snapshot).toMatchObject({ status: "preview", exists: true, path: file });
      expect(Array.from(yield* fs.readFile(file))).toEqual(
        Array.from(new TextEncoder().encode(header)),
      );
      yield* fs.writeFileString(file, header + "!");
      expect((yield* check(snapshot.revision)).status).toBe("changed");
      const fresh = yield* check();
      const result = yield* check(fresh.revision);
      expect(result.status).toBe("saved");
      expect((yield* check(fresh.revision)).status).toBe("exists");
      expect((yield* check(undefined, "以后导出都按日期命名")).status).toBe("exists");
      expect(Array.from(yield* fs.readFile(file))).toEqual(
        Array.from(new TextEncoder().encode(header + "!\r\n- 以后导出都按日期命名。\r\n")),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "requires exclusive creation, handles new project files and never replaces a different guide",
  () =>
    Effect.gen(function* () {
      const { fs, config, workspace, docs, file, mapped, check } = yield* fixture;
      const preview = yield* check();
      expect(preview).toMatchObject({ status: "preview", exists: false, path: file });
      expect(yield* fs.exists(file)).toBe(false);
      yield* fs.writeFileString(
        config,
        JSON.stringify([{ workspaceRoot: workspace, guideRoot: docs }]),
      );
      expect((yield* check(preview.revision)).status).toBe("changed");
      const confirmed = yield* check();
      expect(confirmed).toMatchObject({ status: "preview", exists: false, path: mapped });
      expect((yield* check(confirmed.revision, "Edited rule")).status).toBe("saved");
      expect(yield* fs.exists(file)).toBe(false);
      expect(yield* fs.readFileString(mapped)).toBe("- Edited rule\n");
      const existing = yield* check();
      yield* fs.writeFileString(file, "Other editor");
      expect((yield* check(existing.revision)).status).toBe("changed");
      expect(yield* fs.readFileString(file)).toBe("Other editor");
      expect(yield* fs.readFileString(mapped)).toBe("- Edited rule\n");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "declines non-text files, links, credentials, multiline changes and ambiguous guide mappings",
  () =>
    Effect.gen(function* () {
      const { fs, config, workspace, docs, file, mapped, check } = yield* fixture;
      expect((yield* check(undefined, "API_KEY = secret-value")).status).toBe("unavailable");
      expect((yield* check(undefined, "one\ntwo")).status).toBe("unavailable");
      yield* fs.writeFileString(
        config,
        JSON.stringify([1, 2].map(() => ({ workspaceRoot: workspace, guideRoot: docs }))),
      );
      expect((yield* check()).status).toBe("unavailable");
      yield* fs.writeFile(file, new Uint8Array([255, 254, 0, 0]));
      expect((yield* check()).status).toBe("unavailable");
      yield* fs.writeFileString(file, "plain");
      yield* fs.link(file, mapped);
      expect((yield* check()).status).toBe("unavailable");
      expect(yield* fs.readFileString(file)).toBe("plain");
    }).pipe(Effect.provide(NodeServices.layer)),
);
