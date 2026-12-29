import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

interface TitleRevision {
  readonly sequence: number;
  readonly title: string;
  readonly changedAt: string | null;
}

const pageSize = 50;

// T3 compacts metadata events. Keep just titles, independently of event retention and
// the upstream migration sequence. The trigger sees the same transaction as the rename,
// including edits from stock clients, and never carries a history into a fork.
export const ensureQhTitleHistory = Effect.fn("QhTitleHistory.ensure")(function* (
  sql: SqlClient.SqlClient,
) {
  const installed =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='qh_title_revisions'`;
  if (installed.length) return;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`CREATE TABLE IF NOT EXISTS qh_title_revisions (
      sequence INTEGER PRIMARY KEY, thread_id TEXT NOT NULL, title TEXT NOT NULL, changed_at TEXT
    )`;
      yield* sql`CREATE INDEX IF NOT EXISTS qh_title_thread_idx ON qh_title_revisions(thread_id,sequence)`;
      // Seed only on first use. Older installations may have lost some events; a title from
      // a surviving snapshot is evidence of a name but not of when a rename took place.
      yield* sql`
      WITH known AS (
        SELECT e.stream_id, e.sequence, e.event_type, e.occurred_at,
          CASE WHEN json_valid(e.payload_json) THEN json_extract(e.payload_json, '$.title') END AS title
        FROM orchestration_events e
        JOIN orchestration_v2_projection_threads p ON p.thread_id = e.stream_id AND p.deleted_at IS NULL
        WHERE e.application_event_version = 2 AND e.aggregate_kind = 'thread'
          AND e.event_type IN ('thread.created','thread.metadata-updated','thread.archived',
            'thread.unarchived','thread.settled','thread.unsettled','thread.model-selection-updated')
      ), changes AS (
        SELECT *, LAG(title) OVER (PARTITION BY stream_id ORDER BY sequence) AS previous
        FROM known WHERE typeof(title)='text' AND trim(title)<>''
      )
      INSERT INTO qh_title_revisions(thread_id,title,changed_at)
      SELECT stream_id,title,CASE WHEN event_type IN ('thread.created','thread.metadata-updated') THEN occurred_at END
      FROM changes WHERE (previous IS NULL OR previous <> title)
        AND NOT EXISTS(SELECT 1 FROM qh_title_revisions LIMIT 1)
      ORDER BY sequence
    `;
      yield* sql`
      INSERT INTO qh_title_revisions(thread_id,title,changed_at)
      SELECT p.thread_id,p.title,NULL FROM orchestration_v2_projection_threads p
      WHERE p.deleted_at IS NULL AND p.title IS NOT (
        SELECT h.title FROM qh_title_revisions h WHERE h.thread_id=p.thread_id ORDER BY h.sequence DESC LIMIT 1
      )
    `;
      yield* sql`
      CREATE TRIGGER IF NOT EXISTS qh_title_on_create
      AFTER INSERT ON orchestration_v2_projection_threads WHEN NEW.deleted_at IS NULL
      BEGIN
        INSERT INTO qh_title_revisions(thread_id,title,changed_at) VALUES(NEW.thread_id,NEW.title,NEW.created_at);
      END
    `;
      yield* sql`
      CREATE TRIGGER IF NOT EXISTS qh_title_on_rename
      AFTER UPDATE OF title ON orchestration_v2_projection_threads
      WHEN NEW.deleted_at IS NULL AND NEW.title IS NOT OLD.title
      BEGIN
        INSERT INTO qh_title_revisions(thread_id,title,changed_at) VALUES(NEW.thread_id,NEW.title,NEW.updated_at);
      END
    `;
      yield* sql`
      CREATE TRIGGER IF NOT EXISTS qh_title_on_tombstone
      AFTER UPDATE OF deleted_at ON orchestration_v2_projection_threads
      WHEN NEW.deleted_at IS NOT NULL
      BEGIN
        DELETE FROM qh_title_revisions WHERE thread_id=NEW.thread_id;
      END
    `;
      yield* sql`
      CREATE TRIGGER IF NOT EXISTS qh_title_on_delete
      AFTER DELETE ON orchestration_v2_projection_threads
      BEGIN
        DELETE FROM qh_title_revisions WHERE thread_id=OLD.thread_id;
      END
    `;
    }),
  );
});

export const readQhTitleHistory = Effect.fn("QhTitleHistory.read")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
  before?: number,
) {
  const rows = yield* sql<TitleRevision>`
    SELECT h.sequence,h.title,h.changed_at AS "changedAt"
    FROM qh_title_revisions h
    JOIN orchestration_v2_projection_threads p ON p.thread_id = h.thread_id
    WHERE h.thread_id = ${threadId} AND p.deleted_at IS NULL
      AND h.sequence < ${before ?? Number.MAX_SAFE_INTEGER}
    ORDER BY h.sequence DESC LIMIT ${pageSize + 1}
  `;
  return { entries: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
});
