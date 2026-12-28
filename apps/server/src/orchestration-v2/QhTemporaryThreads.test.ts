import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Sqlite from "../persistence/Sqlite.ts";
import { sweep } from "./QhTemporaryThreadService.ts";
import {
  canExpireQhThread,
  canExpireQhSubagent,
  listQhExpiryCandidates,
  qhTemporaryArchiveAt,
} from "./QhTemporaryThreads.ts";

const hour = 3_600_000;
const day = 24 * hour;
const start = Date.UTC(2026, 10, 1, 1);
const dt = (ms: number) => DateTime.makeUnsafe(start + ms);
const iso = (ms: number) => DateTime.formatIso(dt(ms));
const memory = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);

const makeThread = Effect.fn("QhTemporaryTest.makeThread")(function* (
  id: string,
  stamp: string | null | undefined,
  archive: number | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const payload = JSON.stringify({ qhTemporarySince: stamp });
  yield* sql`INSERT INTO orchestration_v2_projection_threads (
    thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
    created_at, updated_at, archived_at, deleted_at, payload_json
  ) VALUES (
    ${id},'p',${id},'codex','full-access','default',${iso(0)},${iso(0)},
    ${archive == null ? null : iso(archive)},NULL,${payload}
  )`;
});

it.effect(
  "only opted-in conversations expire, at 24 hours and at seven full days after archiving",
  () =>
    Effect.gen(function* () {
      yield* makeThread("ordinary", undefined);
      yield* makeThread("ordinary-archived", null, 0);
      yield* makeThread("invalid", "bad");
      yield* makeThread("new", iso(0));
      yield* makeThread("archived", iso(0), day);
      const candidates = (ms: number) =>
        listQhExpiryCandidates(dt(ms)).pipe(
          Effect.map((rows) => rows.map((row) => row.threadId).sort()),
        );
      expect(yield* candidates(day - 1)).toEqual([]);
      expect(yield* candidates(day)).toEqual(["new"]);
      expect(yield* qhTemporaryArchiveAt(ThreadId.make("new"), dt(0))).toEqual(dt(day));
      expect(yield* candidates(8 * day - 1)).toEqual(["new"]);
      expect(yield* candidates(8 * day)).toEqual(["archived", "new"]);
      const archived = ThreadId.make("archived");
      const guard = { since: dt(0), archivedAt: dt(day) };
      expect(yield* canExpireQhThread(archived, guard, dt(8 * day - 1))).toBe(false);
      expect(yield* canExpireQhThread(archived, guard, dt(8 * day))).toBe(true);
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "rejects stale decisions after cancel, re-enable, restore, new activity and a later archive",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = ThreadId.make("test");
      yield* makeThread(id, iso(0), day);
      const guard = { since: dt(0), archivedAt: dt(day) };
      const ready = canExpireQhThread(id, guard, dt(10 * day));
      expect(yield* ready).toBe(true);
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = '{}'`;
      expect(yield* ready).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = ${JSON.stringify({ qhTemporarySince: iso(hour) })}`;
      expect(yield* ready).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = ${JSON.stringify({ qhTemporarySince: iso(0) })}, archived_at = NULL`;
      expect(yield* ready).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = ${iso(2 * day)}`;
      expect(yield* ready).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = ${iso(day)}`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
    VALUES ('m',${id},'user',0,${iso(9 * day)},${iso(9 * day)},'{}')`;
      expect(yield* ready).toBe(false);
      expect(yield* canExpireQhThread(id, guard, dt(16 * day))).toBe(true);
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = ${iso(10 * day)}`;
      expect(yield* canExpireQhThread(id, guard, dt(16 * day))).toBe(false);
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "counts idle time from task completion and protects requests, queues and child work",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = ThreadId.make("work");
      yield* makeThread(id, iso(0));
      const eligible = canExpireQhThread(id, { since: dt(0), archivedAt: null }, dt(4 * day));
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id, thread_id,ordinal,provider,status,requested_at,payload_json)
    VALUES ('r',${id},1,'codex','queued',${iso(hour)},'{}')`;
      for (const status of ["queued", "preparing", "starting", "running", "waiting"]) {
        yield* sql`UPDATE orchestration_v2_projection_runs SET status = ${status}`;
        expect(yield* eligible).toBe(false);
      }
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed', completed_at = ${iso(3 * day + 1)}`;
      expect(yield* eligible).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_runs SET completed_at = ${iso(3 * day)}`;
      expect(yield* eligible).toBe(true);
      expect(yield* qhTemporaryArchiveAt(id, dt(0))).toEqual(dt(4 * day));
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id, thread_id,node_id,kind,status,created_at,payload_json)
    VALUES ('q',${id},'n','approval','pending',${iso(hour)},'{}')`;
      expect(yield* eligible).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status = 'resolved', resolved_at = ${iso(day)}`;
      expect(yield* eligible).toBe(true);
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id, thread_id,parent_node_id, provider,origin,status,updated_at,payload_json)
    VALUES ('a',${id},'n','codex','provider_native','running',${iso(hour)},'{}')`;
      expect(yield* eligible).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed',completed_at=${iso(day)},completion_delivery_state='pending'`;
      expect(yield* eligible).toBe(false);
      yield* sql`UPDATE orchestration_v2_projection_subagents SET completion_delivery_state='delivered'`;
      expect(yield* eligible).toBe(true);
      yield* sql`INSERT INTO orchestration_v2_projection_provider_threads(provider_thread_id,thread_id,provider,status,updated_at,payload_json)
    VALUES('provider',${id},'codex','idle',${iso(day)},'{"pendingBackgroundTasks":[{"kind":"background_task"}]}')`;
      expect(yield* eligible).toBe(false);
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "after an extended shutdown dispatches only the current stage through the native lifecycle",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(start + 50 * day);
      yield* makeThread("never-archived", iso(0));
      yield* makeThread("restored", null);
      yield* makeThread("in-grace", iso(0), 45 * day);
      yield* makeThread("expired", iso(0), 42 * day);
      const calls: string[] = [];
      const ids = new Set<string>();
      const result = yield* sweep({
        dispatch: (command) => {
          if (command.type === "thread.archive" || command.type === "thread.delete") {
            expect(command.qhExpiryGuard).toBeDefined();
            calls.push(command.type + " " + command.threadId);
            ids.add(command.commandId);
          }
          return Effect.succeed({ sequence: 0, storedEvents: [] });
        },
      });
      expect(calls.sort()).toEqual(["thread.archive never-archived", "thread.delete expired"]);
      expect(ids.size).toBe(2);
      expect(result).toEqual({ archived: 0, deleted: 0 });
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "protects regular chats, manual opt-outs and user-authored descendants from cascaded expiry",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = ThreadId.make("descendant");
      yield* makeThread(id, undefined);
      const ready = canExpireQhSubagent(id, dt(10 * day));
      expect(yield* ready).toBe(false);
      const child = {
        createdBy: "agent",
        creationSource: "mcp",
        lineage: { relationshipToParent: "subagent", parentThreadId: "parent" },
      };
      const set = (record: object) =>
        sql`UPDATE orchestration_v2_projection_threads SET payload_json = ${JSON.stringify(record)}`;
      yield* set({ ...child, qhTemporarySince: null });
      expect(yield* ready).toBe(false);
      yield* set({ ...child, lineage: { ...child.lineage, sideChat: true } });
      expect(yield* ready).toBe(false);
      yield* set(child);
      expect(yield* ready).toBe(true);
      yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
      VALUES ('m',${id},'user',0,${iso(hour)},${iso(hour)},'{"createdBy":"agent"}')`;
      expect(yield* ready).toBe(true);
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json = '{"createdBy":"user"}'`;
      expect(yield* ready).toBe(false);
    }).pipe(Effect.provide(memory)),
);

it.effect("catch-up counts shutdown time without backdating past actual activity", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = ThreadId.make("offline");
    yield* makeThread(id, iso(0));
    yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
       VALUES ('m',${id},'assistant',0,${iso(hour)},${iso(2 * hour)},'{}')`;
    const due = yield* qhTemporaryArchiveAt(id, dt(0));
    expect(due).toEqual(dt(2 * hour + day));
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at=${DateTime.formatIso(due)}`;
    const guard = { since: dt(0), archivedAt: due };
    expect(yield* canExpireQhThread(id, guard, dt(2 * hour + 8 * day - 1))).toBe(false);
    expect(yield* canExpireQhThread(id, guard, dt(2 * hour + 8 * day))).toBe(true);
  }).pipe(Effect.provide(memory)),
);
