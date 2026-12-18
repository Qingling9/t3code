import type { LimitAccount, LimitPool } from "@t3tools/shared/usageLimits";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
export const EXPIRING_SOON_MS = 7 * DAY_MS;

const FORCED_REFRESH_STORAGE_KEY = "ql.forcedRefreshes";

export interface BankedResetCreditItem {
  readonly id: string;
  readonly label: string;
  readonly accountLabel: string | null;
  readonly count: number;
  readonly expiresAt: number | null;
  readonly isExpiringSoon: boolean;
}

export interface BankedResetCreditsSummary {
  readonly totalCount: number;
  readonly earliestExpiresAt: number | null;
  readonly isExpiringSoon: boolean;
  readonly items: readonly BankedResetCreditItem[];
}

export interface ForcedRefreshItem {
  readonly id: string;
  readonly driver: string;
  readonly at: number;
  readonly note: string | null;
}

export function formatChineseCountdown(targetAt: number | null | undefined, now: number): string | null {
  if (targetAt === null || targetAt === undefined || !Number.isFinite(targetAt)) return null;
  const remaining = targetAt - now;
  if (remaining <= 0) return "即将";
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  const minutes = Math.max(1, Math.floor((remaining % HOUR_MS) / MINUTE_MS));
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  if (hours > 0) return `${hours}时${minutes > 0 ? `${minutes}分` : ""}`;
  return `${minutes}分`;
}

export function formatExactDateTime(ts: number | null | undefined): string | null {
  if (ts === null || ts === undefined || !Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function accountLabelOf(account: LimitAccount, includeAccount: boolean): string | null {
  if (!includeAccount) return null;
  return account.displayName || account.email || account.driver;
}

export function collectBankedResetCredits(pool: LimitPool, now: number): BankedResetCreditsSummary {
  const items: BankedResetCreditItem[] = [];
  let totalCount = 0;
  let earliestExpiresAt: number | null = null;
  const multiAccount = pool.accounts.length > 1;

  for (const account of pool.accounts) {
    const credits = account.limits.resetCredits;
    if (!credits) continue;
    const accLabel = accountLabelOf(account, multiAccount);
    if (credits.options && credits.options.length > 0) {
      let optionSum = 0;
      for (const option of credits.options) {
        if (option.availableCount <= 0) continue;
        optionSum += option.availableCount;
        const rawIso = option.expiresAt ?? credits.nextExpiresAt;
        const ts = rawIso ? Date.parse(rawIso) : Number.NaN;
        const expiresAt = Number.isFinite(ts) ? ts : null;
        if (expiresAt !== null && (earliestExpiresAt === null || expiresAt < earliestExpiresAt)) {
          earliestExpiresAt = expiresAt;
        }
        items.push({
          id: `${account.key}:${option.creditId}`,
          label: option.label,
          accountLabel: accLabel,
          count: option.availableCount,
          expiresAt,
          isExpiringSoon: expiresAt !== null && expiresAt - now <= EXPIRING_SOON_MS,
        });
      }
      totalCount += Math.max(credits.availableCount, optionSum);
    } else if (credits.availableCount > 0) {
      const ts = credits.nextExpiresAt ? Date.parse(credits.nextExpiresAt) : Number.NaN;
      const expiresAt = Number.isFinite(ts) ? ts : null;
      if (expiresAt !== null && (earliestExpiresAt === null || expiresAt < earliestExpiresAt)) {
        earliestExpiresAt = expiresAt;
      }
      totalCount += credits.availableCount;
      items.push({
        id: `${account.key}:summary`,
        label: "可用重置次数",
        accountLabel: accLabel,
        count: credits.availableCount,
        expiresAt,
        isExpiringSoon: expiresAt !== null && expiresAt - now <= EXPIRING_SOON_MS,
      });
    }
  }

  items.sort(
    (a, b) =>
      (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER),
  );

  return {
    totalCount,
    earliestExpiresAt,
    isExpiringSoon: earliestExpiresAt !== null && earliestExpiresAt - now <= EXPIRING_SOON_MS,
    items,
  };
}

/**
 * Reads user-configured upcoming forced (non-bankable) quota refreshes from localStorage key
 * `ql.forcedRefreshes`, formatted as JSON array:
 * `[{ "driver": "codex" | "antigravity" | "claudeAgent", "at": "2026-12-25T00:00:00+08:00", "note": "可选说明" }]`
 */
export function collectUpcomingForcedRefreshes(
  driver: string,
  now: number,
): readonly ForcedRefreshItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FORCED_REFRESH_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const results: ForcedRefreshItem[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parsed[i];
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const entryDriver = typeof rec.driver === "string" ? rec.driver.trim() : "";
      if (entryDriver !== "*" && entryDriver.toLowerCase() !== driver.toLowerCase()) continue;
      const atRaw = typeof rec.at === "string" || typeof rec.at === "number" ? rec.at : null;
      const ts = typeof atRaw === "number" ? atRaw : atRaw ? Date.parse(atRaw) : Number.NaN;
      if (!Number.isFinite(ts) || ts <= now) continue;
      results.push({
        id: `${driver}:${i}:${ts}`,
        driver: entryDriver,
        at: ts,
        note: typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : null,
      });
    }
    results.sort((a, b) => a.at - b.at);
    return results;
  } catch {
    return [];
  }
}
