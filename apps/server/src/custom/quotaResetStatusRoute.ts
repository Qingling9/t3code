import type { QuotaResetAnnouncement, QuotaResetStatusResponse } from "@t3tools/contracts/usage";
import * as DateTime from "effect/DateTime";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const CACHE_MS = 15 * 60_000;
const sources = {
  codex: "https://codex-resets.com/zh-CN",
  antigravity: "https://gemini-resets.com/",
} as const;

const field = Schema.optionalKey(Schema.NullOr(Schema.String));
const notice = Schema.Struct({
  id: field,
  tweet_id: field,
  tweet_url: field,
  announced_at: field,
  observed_at: field,
  expires_at: field,
  scheduled_for: field,
  reset_type: field,
  status: field,
  scope: field,
  text: field,
  author: field,
  source: Schema.optionalKey(Schema.NullOr(Schema.Struct({ url: field, author: field }))),
});
const decodeStatus = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.Struct({
      scheduled_reset: Schema.NullOr(notice),
      active_watch: Schema.NullOr(notice),
      latest_reset: Schema.NullOr(notice),
    }),
  }),
);

function normalize(item: typeof notice.Type, fallback: string) {
  const announcedAt = item.announced_at || item.observed_at || "";
  const id = item.id || item.tweet_id || item.scheduled_for || announcedAt || item.expires_at;
  if (!id?.trim()) throw new Error("Missing reset ID");
  const url = URL.parse(item.source?.url || item.tweet_url || "");
  return {
    id,
    announcedAt,
    text: item.text ?? "",
    author: item.source?.author || item.author || "",
    url: url?.protocol === "https:" ? url.href : fallback,
    ...(item.expires_at ? { expiresAt: item.expires_at } : {}),
    ...(item.scope ? { scope: item.scope } : {}),
  };
}

async function fetchSource(
  sourceUrl: string,
  request: typeof globalThis.fetch,
  checkedAt: string,
): Promise<QuotaResetAnnouncement> {
  const response = await request(new URL("/api/v1/status", sourceUrl), {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const {
    scheduled_reset: scheduled,
    active_watch: watch,
    latest_reset: latest,
  } = decodeStatus(await response.json()).data;
  return {
    sourceUrl,
    scheduledReset: scheduled && {
      ...normalize(scheduled, sourceUrl),
      status: scheduled.status ?? "",
      scheduledFor: scheduled.scheduled_for ?? "",
      resetType: scheduled.reset_type ?? "",
    },
    activeWatch: watch && normalize(watch, sourceUrl),
    latestReset: latest && {
      ...normalize(latest, sourceUrl),
      resetType: latest.reset_type ?? "",
    },
    checkedAt,
  };
}

function monitor(sourceUrl: string) {
  let cached: QuotaResetAnnouncement | undefined;
  let pending: Promise<QuotaResetAnnouncement> | undefined;
  return (refresh: boolean, request: typeof globalThis.fetch, now: DateTime.Utc) => {
    const checkedAt = DateTime.formatIso(now);
    if (
      !refresh &&
      cached &&
      DateTime.toEpochMillis(now) - Date.parse(cached.checkedAt) < CACHE_MS
    ) {
      return Promise.resolve(cached);
    }
    pending ??= fetchSource(sourceUrl, request, checkedAt)
      .then((result) => {
        cached = result;
        return result;
      })
      .catch(() => ({
        ...(cached ?? {
          sourceUrl,
          scheduledReset: null,
          activeWatch: null,
          latestReset: null,
          checkedAt,
        }),
        error: "Reset feed unavailable",
      }))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}

const codex = monitor(sources.codex);
const antigravity = monitor(sources.antigravity);

export const quotaResetStatus = Effect.fn("QuotaReset.status")(function* (refresh: boolean) {
  const now = yield* DateTime.now;
  const request = yield* FetchHttpClient.Fetch;
  return yield* Effect.promise(async (): Promise<QuotaResetStatusResponse> => {
    const [codexStatus, antigravityStatus] = await Promise.all([
      codex(refresh, request, now),
      antigravity(refresh, request, now),
    ]);
    return { codex: codexStatus, antigravity: antigravityStatus };
  });
});
