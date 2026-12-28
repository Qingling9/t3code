import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

const day = 24 * 60 * 60 * 1000;

interface ExpiryGuard {
  readonly since: DateTime.Utc;
  readonly archivedAt: DateTime.Utc | null;
}

interface Candidate {
  readonly threadId: ThreadId;
  readonly guard: ExpiryGuard;
}

// Only an explicit, server-stamped opt-in starts a clock. In particular, old, imported and
// already archived conversations without the marker must never be selected for cleanup.
export const listQhExpiryCandidates = Effect.fn("QhTemporaryThreads.candidates")(function* (
  now: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ thread_id: string; since: string; archived_at: string | null }>`
    SELECT thread_id, json_extract(payload_json, '$.qhTemporarySince') AS since, archived_at
    FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL
      AND instr(payload_json, '"qhTemporarySince"') > 0
      AND CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.qhTemporarySince') = 'text' ELSE 0 END
  `;
  const candidates: Candidate[] = [];
  for (const row of rows) {
    const since = Option.getOrNull(DateTime.make(row.since));
    const archivedAt =
      row.archived_at === null ? null : Option.getOrNull(DateTime.make(row.archived_at));
    if (
      !since ||
      DateTime.formatIso(since) !== row.since ||
      (row.archived_at !== null &&
        (!archivedAt || DateTime.formatIso(archivedAt) !== row.archived_at))
    )
      continue;
    const cutoff = DateTime.toEpochMillis(now) - (archivedAt ? 7 * day : day);
    if (
      DateTime.toEpochMillis(since) > cutoff ||
      (archivedAt && DateTime.toEpochMillis(archivedAt) > cutoff)
    )
      continue;
    candidates.push({ threadId: ThreadId.make(row.thread_id), guard: { since, archivedAt } });
  }
  return candidates;
});

// For a deferred automatic archive, the grace period starts when the conversation first
// reached 24 hours of inactivity, even if the host was off at that instant. Do not use the
// last-visited or metadata timestamps. They change when opening, pinning or renaming a thread.
const lastActivity = Effect.fn("QhTemporaryThreads.lastActivity")(function* (
  threadId: ThreadId,
  since: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ latest: string }>`
    SELECT max(at) AS latest FROM (
      SELECT ${DateTime.formatIso(since)} AS at
      UNION ALL SELECT created_at FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}
      UNION ALL SELECT max(created_at, updated_at) FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}
      UNION ALL SELECT coalesce(completed_at, requested_at) FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId}
      UNION ALL SELECT coalesce(completed_at,started_at) FROM orchestration_v2_projection_provider_turns WHERE thread_id = ${threadId}
      UNION ALL SELECT updated_at FROM orchestration_v2_projection_provider_threads WHERE thread_id = ${threadId}
      UNION ALL SELECT coalesce(resolved_at, created_at) FROM orchestration_v2_projection_runtime_requests WHERE thread_id = ${threadId}
      UNION ALL SELECT coalesce(completed_at,updated_at) FROM orchestration_v2_projection_subagents WHERE thread_id = ${threadId} OR child_thread_id = ${threadId}
      UNION ALL SELECT ended_at FROM workflow_steps WHERE thread_id = ${threadId}
    )
  `;
  const latest = row && Option.getOrNull(DateTime.make(row.latest));
  // A corrupt date cannot authorize earlier expiry.
  return latest && DateTime.formatIso(latest) === row?.latest ? latest : yield* DateTime.now;
});

export const qhTemporaryArchiveAt = Effect.fn("QhTemporaryThreads.archiveAt")(function* (
  threadId: ThreadId,
  since: DateTime.Utc,
) {
  return DateTime.add(yield* lastActivity(threadId, since), { milliseconds: day });
});

// The cascade case is strictly limited to internal agent work. A cancelled opt-in is
// explicitly null, while never-touched children have no key. Do not conflate the two.
const readyForExpiry = Effect.fn("QhTemporaryThreads.ready")(function* (
  threadId: ThreadId,
  guard: ExpiryGuard | null,
  now: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;
  const deadline = DateTime.toEpochMillis(now) - (guard?.archivedAt === null ? day : 7 * day);
  if (
    guard &&
    (DateTime.toEpochMillis(guard.since) > deadline ||
      (guard.archivedAt !== null && DateTime.toEpochMillis(guard.archivedAt) > deadline))
  )
    return false;
  const cutoff = DateTime.formatIso(DateTime.makeUnsafe(deadline));
  const at = DateTime.formatIso(now);
  const scope = guard
    ? sql`
      AND t.archived_at IS ${guard.archivedAt ? DateTime.formatIso(guard.archivedAt) : null}
      AND json_extract(t.payload_json, '$.qhTemporarySince') = ${DateTime.formatIso(guard.since)}
  `
    : sql`
      AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
      AND json_type(t.payload_json, '$.lineage.parentThreadId') = 'text'
      AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
      AND json_extract(t.payload_json, '$.createdBy') = 'agent'
      AND json_extract(t.payload_json, '$.creationSource') IN ('mcp','provider')
      AND json_type(t.payload_json, '$.qhTemporarySince') IS NULL
      AND json_extract(t.payload_json, '$.pinnedAt') IS NULL
      AND (t.archived_at IS NULL OR julianday(t.archived_at) <= julianday(${cutoff}))
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id = t.thread_id
          AND m.role = 'user' AND json_extract(m.payload_json,'$.createdBy') IS NOT 'agent'
      )
  `;
  const result = yield* sql<{ eligible: number }>`
    SELECT 1 AS eligible FROM orchestration_v2_projection_threads t
    WHERE t.thread_id = ${threadId} AND t.deleted_at IS NULL
      ${scope}
      AND julianday(t.created_at) <= julianday(${cutoff})
      AND coalesce(json_extract(t.payload_json, '$.snoozedUntil'), '') <= ${at}
      AND coalesce(json_extract(t.payload_json, '$.limitRecovery.resetAt'), '') <= ${at}
      AND NOT EXISTS (
        SELECT 1 FROM json_each(t.payload_json, '$.guestShare.messages') guest
        WHERE json_extract(guest.value, '$.status') = 'pending'
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id = t.thread_id
          AND (m.streaming <> 0 OR (julianday(max(m.created_at, m.updated_at)) <= julianday(${cutoff})) IS NOT TRUE)
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.thread_id = t.thread_id AND (
          r.status NOT IN ('completed','cancelled','failed','interrupted','rolled_back')
          OR (julianday(coalesce(r.completed_at, r.requested_at)) <= julianday(${cutoff})) IS NOT TRUE
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_provider_sessions s WHERE s.thread_id = t.thread_id
          AND s.status NOT IN ('ready','stopped','error')
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_provider_threads p WHERE p.thread_id = t.thread_id
          AND (p.status = 'active' OR json_array_length(p.payload_json, '$.pendingBackgroundTasks') > 0)
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_provider_turns turn WHERE turn.thread_id = t.thread_id
          AND (turn.status IN ('pending', 'running') OR turn.completed_at > ${cutoff})
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runtime_requests req WHERE req.thread_id = t.thread_id
          AND (req.status = 'pending' OR coalesce(req.resolved_at, req.created_at) > ${cutoff})
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_subagents a
        WHERE (a.thread_id = t.thread_id OR a.child_thread_id = t.thread_id)
          AND (a.completion_delivery_state IN ('pending','claimed')
            OR (a.status NOT IN ('completed','cancelled','failed','interrupted')
              AND NOT (a.origin = 'provider_native' AND a.status = 'idle' AND a.completed_at IS NOT NULL))
            OR coalesce(a.completed_at, a.updated_at) > ${cutoff})
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_thread_launch_workflows w WHERE w.thread_id = t.thread_id
          AND w.status NOT IN ('completed','cancelled','failed')
      )
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_effect_outbox e WHERE e.thread_id = t.thread_id
          AND e.status IN ('pending','leased','running')
      )
      AND NOT EXISTS (
        SELECT 1 FROM workflow_steps w WHERE w.thread_id = t.thread_id
          AND (w.ended_at IS NULL OR w.ended_at > ${cutoff})
      )
      AND NOT EXISTS (
        SELECT 1 FROM scheduled_tasks st WHERE st.enabled = 1
          AND (st.thread_id = t.thread_id OR st.pending_outcome_thread_id = t.thread_id)
      )
      AND NOT EXISTS (SELECT 1 FROM pending_settle_scripts p WHERE p.thread_id = t.thread_id)
  `;
  if (result.length !== 1) return false;
  return (
    DateTime.toEpochMillis(yield* lastActivity(threadId, guard?.since ?? DateTime.makeUnsafe(0))) <=
    deadline
  );
});

// Always recheck under the dispatch lock. Merely reading a conversation does not reset the clock.
export const canExpireQhThread = (threadId: ThreadId, guard: ExpiryGuard, now: DateTime.Utc) =>
  readyForExpiry(threadId, guard, now);

// Only called with descendant IDs gathered and locked by a guarded parent delete.
export const canExpireQhSubagent = (threadId: ThreadId, now: DateTime.Utc) =>
  readyForExpiry(threadId, null, now);
