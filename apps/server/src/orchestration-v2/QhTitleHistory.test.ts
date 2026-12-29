import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import { ensureQhTitleHistory, readQhTitleHistory } from "./QhTitleHistory.ts";

const memory = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);
const thread = ThreadId.make("thread:first");
const add = Effect.fn("QhTitleHistoryTest.add")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO orchestration_v2_projection_threads
    (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
    VALUES (${id},'p','First','codex','full-access','default','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z','{}')`;
});
it.effect(
  "keeps real renames once across a restart, navigation, archiving and paging, until deletion",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* ensureQhTitleHistory(sql);
      yield* add(thread);
      yield* add("sibling");
      yield* sql`UPDATE orchestration_v2_projection_threads SET title=title,archived_at='2026-01-12' WHERE thread_id=${thread}`;
      expect((yield* readQhTitleHistory(sql, thread)).entries).toHaveLength(1);
      for (let i = 0; i < 54; i++) {
        yield* sql`UPDATE orchestration_v2_projection_threads SET title=${"Title " + i} WHERE thread_id=${thread}`;
      }
      yield* ensureQhTitleHistory(sql);
      const latest = yield* readQhTitleHistory(sql, thread);
      expect(latest.entries).toHaveLength(50);
      expect(latest.hasMore).toBe(true);
      expect(latest.entries[0]).toMatchObject({
        title: "Title 53",
        changedAt: "2026-01-01T00:00:00Z",
      });
      const next = yield* readQhTitleHistory(sql, thread, latest.entries.at(-1)!.sequence);
      expect(next.hasMore).toBe(false);
      expect(next.entries.map((x) => x.title)).toEqual([
        "Title 3",
        "Title 2",
        "Title 1",
        "Title 0",
        "First",
      ]);
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at='2026-12-30' WHERE thread_id=${thread}`;
      expect((yield* readQhTitleHistory(sql, thread)).entries).toHaveLength(0);
      expect(yield* sql`SELECT thread_id FROM qh_title_revisions`).toEqual([
        { thread_id: "sibling" },
      ]);
      yield* sql`DELETE FROM orchestration_v2_projection_threads WHERE thread_id='sibling'`;
      expect(yield* sql`SELECT thread_id FROM qh_title_revisions`).toHaveLength(0);
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "imports a surviving title with no invented time when a device has pruned legacy events",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* add(thread);
      yield* ensureQhTitleHistory(sql);
      expect((yield* readQhTitleHistory(sql, thread)).entries).toEqual([
        { title: "First", changedAt: null, sequence: 1 },
      ]);
    }).pipe(Effect.provide(memory)),
);
