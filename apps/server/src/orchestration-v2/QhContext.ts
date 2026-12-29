import * as DateTime from "effect/DateTime";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  QhContextDetail,
  QhContextSample,
  QhSkillMark,
  QhSourceUse,
  QhMeter,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { getQhCodexSource } from "../provider/QhCodexSources.ts";
import { qhObject } from "./QhInstructions.ts";
import { qhCount } from "./QhRollout.ts";
import { collectUse } from "./QhSourceUsage.ts";
import { readQhRollout } from "./QhRolloutFile.ts";

interface MeterRow {
  readonly thread: string;
  readonly title: string;
  readonly model: string | null;
  readonly usage: string | null;
  readonly start: string | null;
  readonly end: string | null;
}
interface SourceRow {
  readonly provider: string;
  readonly instance: string;
  readonly native: string | null;
  readonly turn: string | null;
  readonly run: string | null;
}

function intervals(ranges: [number, number][]) {
  let end = 0,
    elapsed = 0;
  for (const [since, until] of ranges.sort((a, b) => a[0] - b[0])) {
    elapsed += Math.max(0, until - Math.max(since, end));
    end = Math.max(end, until);
  }
  return elapsed;
}

// Per-turn totals are the canonical main-agent meter. Do not add last-window,
// cache, reasoning, native rollouts or a provider's aggregate on top of it.
export function qhMeters(rows: ReadonlyArray<MeterRow>): QhMeter[] {
  const groups = new Map<
    string,
    {
      row: { -readonly [K in keyof QhMeter]: QhMeter[K] };
      ranges: [number, number][];
      cacheUnknown: boolean;
    }
  >();
  for (const item of rows) {
    let stats: Record<string, unknown> = {};
    try {
      if (item.usage) stats = qhObject(JSON.parse(item.usage));
    } catch {
      /* count as missing */
    }
    if (stats.localCommand === true) continue;
    const models = Array.isArray(stats.models)
      ? stats.models.filter((m): m is string => typeof m === "string" && m.length > 0).slice(0, 8)
      : [];
    const model = (models.length > 0 ? models.join(" + ") : (item.model ?? "")).slice(0, 200);
    const groupKey = JSON.stringify([item.thread, model]);
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        row: {
          threadId: item.thread,
          agent: item.title,
          model,
          runs: 0,
          missing: 0,
          partial: 0,
          input: 0,
          output: 0,
          cached: null,
          extra: null,
          workMs: null,
          elapsedMs: null,
        },
        ranges: [],
        cacheUnknown: false,
      };
      groups.set(groupKey, group);
    }
    const { row, ranges } = group;
    row.runs++;
    const start = Date.parse(item.start ?? "");
    const end = Date.parse(item.end ?? "");
    if (Number.isFinite(start) && end >= start) {
      row.workMs = (row.workMs ?? 0) + (end - start);
      ranges.push([start, end]);
    }
    const received = qhCount(stats.inputTokens),
      generated = qhCount(stats.outputTokens);
    if (
      stats.usageScope !== "main_agent" ||
      stats.usageStatus === "unavailable" ||
      (received === null && generated === null)
    ) {
      row.missing++;
      continue;
    }
    if (stats.usageStatus !== "complete" || generated === null || received === null) row.partial++;
    row.input += received ?? 0;
    row.output += generated ?? 0;
    const cached = qhCount(stats.cachedInputTokens);
    if (cached === null || received === null || received < cached) group.cacheUnknown = true;
    else row.cached = (row.cached ?? 0) + cached;
    const extra = qhObject(stats.otherUsage);
    const input = qhCount(extra.inputTokens),
      output = qhCount(extra.outputTokens);
    if (input !== null && output !== null) row.extra = (row.extra ?? 0) + input + output;
  }
  return Array.from(groups.values(), ({ row, ranges, cacheUnknown }) => ({
    ...row,
    cached: cacheUnknown ? null : row.cached,
    elapsedMs: ranges.length ? intervals(ranges) : null,
  }));
}

export async function qhInspectRecords(
  rows: ReadonlyArray<SourceRow>,
  usage: QhMeter[],
  options: { before?: number; badgesOnly?: boolean; inspectSources?: boolean },
  resolveHome: (id: string) => string | undefined,
  checkedAt: string,
): Promise<QhContextDetail> {
  const sources = new Map<string, { home: string; native: string; turns: Map<string, string> }>();
  let missed = false;
  let partial = false;
  for (const row of rows) {
    if (row.provider !== "codex") continue;
    const home = resolveHome(row.instance);
    if (!home || !row.native) {
      missed = true;
      continue;
    }
    const key = JSON.stringify([home, row.native]);
    let source = sources.get(key);
    if (!source) {
      source = { home, native: row.native, turns: new Map<string, string>() };
      sources.set(key, source);
    }
    if (row.turn && row.run) source.turns.set(row.turn, row.run);
    else missed = true;
  }
  const samples: QhContextSample[] = [];
  const marks: QhSkillMark[] = [];
  const observed = new Map<string, QhSourceUse>();
  const tagged = new Set<string>();
  let found = false,
    pending = false;
  let budget = 16 * 1024 * 1024;
  for (const { home, native, turns } of sources.values()) {
    if (budget <= 0) {
      pending = true;
      break;
    }
    const source = await readQhRollout(home, native);
    if (!source) {
      missed = true;
      continue;
    }
    const { ledger } = source;
    budget -= source.bytes;
    pending = pending || source.pending;
    partial = partial || ledger.skipped > 0 || ledger.incomplete;
    // A copied fork can contain the parent's entire history. A provider-turn
    // reference must map to this QH thread before we expose even the run marker.
    if (options.inspectSources) {
      for (const row of ledger.observations) {
        if (turns.has(row.turn) && !collectUse(observed, row)) partial = true;
      }
    }
    for (const tag of ledger.tags) {
      const runId = turns.get(tag.turn);
      const key = JSON.stringify([runId, tag.name.toLowerCase(), tag.at]);
      if (!runId || tagged.has(key)) continue;
      tagged.add(key);
      if (
        options.inspectSources &&
        !collectUse(observed, {
          category: "skill",
          label: tag.name,
          at: tag.at,
          evidence: tag.evidence,
        })
      )
        partial = true;
      marks.push({ runId, skill: tag.name, at: tag.at, evidence: tag.evidence });
    }
    if (options.badgesOnly) {
      found = true;
      continue;
    }
    let continuous = false;
    for (const { turn, data } of ledger.points) {
      const runId = turns.get(turn);
      if (!runId) {
        continuous = false;
        continue;
      }
      found = true;
      const history = data.history;
      const prior = samples.at(-1);
      // Pair only adjacent readings from the same verified native conversation,
      // before combining different providers' pages in chronological order.
      if (continuous && prior && prior.kind !== "usage" && data.used !== null) {
        samples[samples.length - 1] = { ...prior, following: data.used };
      }
      samples.push({
        ...data,
        runId,
        previous: continuous ? data.previous : null,
        history: history
          ? {
              ...history,
              keptRuns: [...new Set(history.keptRuns.flatMap((id) => turns.get(id) ?? []))],
            }
          : null,
      });
      continuous = true;
    }
  }
  samples.sort((a, b) => a.at.localeCompare(b.at));
  const end = Math.min(samples.length, Math.max(0, options.before ?? samples.length));
  const begin = Math.max(0, end - 240);
  const status = pending
    ? "pending"
    : found
      ? missed || partial || marks.length > 1024
        ? "partial"
        : "ready"
      : sources.size || missed
        ? "missing"
        : "unsupported";
  return {
    ...(options.inspectSources ? { sources: [...observed.values()] } : {}),
    samples: samples.slice(begin, end),
    total: samples.length,
    next: begin > 0 ? begin : null,
    usage,
    marks: options.inspectSources
      ? []
      : marks.sort((a, b) => a.at.localeCompare(b.at)).slice(-1024),
    status,
    checkedAt,
  };
}

export const readQhContext = Effect.fn("QhContext.read")(function* (
  sql: SqlClient.SqlClient,
  options: { threadId: ThreadId; before?: number; badgesOnly?: boolean; inspectSources?: boolean },
) {
  const id = options.threadId;
  const sources = yield* sql<SourceRow>`
 SELECT p.driver AS provider,p.provider_instance_id AS instance,
   CASE WHEN json_extract(p.payload_json,'$.nativeThreadRef.strength')='strong'
        THEN json_extract(p.payload_json,'$.nativeThreadRef.nativeId') END AS native,
   CASE WHEN json_extract(t.payload_json,'$.nativeTurnRef.strength')='strong'
        THEN json_extract(t.payload_json,'$.nativeTurnRef.nativeId') END AS turn,
   a.run_id AS run
 FROM orchestration_v2_projection_threads h
 JOIN orchestration_v2_projection_provider_threads p ON h.thread_id=p.thread_id
 LEFT JOIN orchestration_v2_projection_provider_turns t
   ON t.provider_thread_id=p.provider_thread_id AND t.thread_id=p.thread_id
 LEFT JOIN orchestration_v2_projection_run_attempts a
   ON a.attempt_id=t.run_attempt_id AND a.thread_id=p.thread_id
 WHERE h.thread_id=${id} AND h.deleted_at IS NULL AND p.driver='codex'
 ORDER BY p.updated_at DESC,t.started_at DESC`;
  const meters = options.badgesOnly
    ? []
    : yield* sql<MeterRow>`
 WITH RECURSIVE family(thread_id) AS (
   SELECT thread_id FROM orchestration_v2_projection_threads
     WHERE thread_id=${id} AND deleted_at IS NULL
   UNION
   SELECT h.thread_id FROM orchestration_v2_projection_threads h JOIN family f
     ON json_extract(h.payload_json,'$.lineage.parentThreadId')=f.thread_id
     WHERE h.deleted_at IS NULL AND json_extract(h.payload_json,'$.lineage.relationshipToParent')='subagent'
 )
 SELECT h.thread_id AS thread, h.title AS title, json_extract(t.payload_json,'$.model') AS model,
   json_extract(t.payload_json,'$.turnTokenUsage') AS usage,t.started_at AS start,t.completed_at AS end
 FROM family f JOIN orchestration_v2_projection_threads h ON f.thread_id=h.thread_id
 JOIN orchestration_v2_projection_provider_turns t ON t.thread_id=h.thread_id
 ORDER BY h.thread_id=${id} DESC,t.started_at ASC`;
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  return yield* Effect.promise(() =>
    qhInspectRecords(
      sources,
      qhMeters(meters),
      options,
      (id) => getQhCodexSource(id)?.home,
      checkedAt,
    ),
  );
});
