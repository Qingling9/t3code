import type { QuotaResetAnnouncement, QuotaResetStatusResponse } from "@t3tools/contracts";
import type { LimitAccount, LimitPool } from "@t3tools/shared/usageLimits";

export type { QuotaResetAnnouncement, QuotaResetStatusResponse };

export const quotaCopy = {
  remainingQuota: "剩余额度",
  openLimits: "剩余额度，打开限额详情",
  viewLimits: "查看限额详情 ›",
  thisWeek: "本周",
  weeklyReset: "周重置",
  noWindow: "该时段暂无额度数据",
  markRead: "标为已读",
  remind: "重新提醒",
  read: "已读",
  unread: "未读",
  refresh: "立即刷新",
  refreshing: "刷新中…",
  notices: "重置公告与提醒",
  scheduled: "官方预告定时刷新",
  watch: "高概率刷新暗示",
  latest: "近期已落地重置",
  forced: "手动强制刷新",
  reached: "已到预定时间",
  pending: "时间待定",
  original: "查看原公告 ↗",
  attribution: "数据来源",
  unavailable: "公告更新失败，当前信息可能已过期。",
  storageFailure: "无法保存已读状态，请检查浏览器存储权限",
  credits: "可用重置次数",
  noCredits: "当前暂无可用重置次数",
  noExpiry: "到期时间未提供",
  details: "打开限额详情页查看与使用 ›",
  remaining: (time: string | null) => `剩余 ${time}`,
  expiration: (time: string, remaining: string | null) => `到期 ${time}（剩余 ${remaining}）`,
  beijing: (time: string) => `北京时间 ${time}`,
  expected: (time: string | null) => `预计 ${time}`,
} as const;

const RESET_LABELS = new Map([
  ["regular", "常规重置"],
  ["full", "全量重置"],
  ["partial", "部分重置"],
  ["banked", "备用重置额度"],
]);

export function resetTypeLabel(type: string): string {
  return RESET_LABELS.get(type) ?? (type || "额度重置");
}

export function announcementForDriver(driver: string, data: QuotaResetStatusResponse | null) {
  return driver === "codex" || driver === "antigravity" ? data?.[driver] : undefined;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
export const EXPIRING_SOON_MS = 7 * DAY_MS;

export const FORCED_REFRESH_STORAGE_KEY = "ql.forcedRefreshes";
const REMINDER_KEY = "ql.quotaPendingForced.v1";
const READ_KEY = "ql.quotaDotReadState.v1";

export function bankedFingerprint(summary: BankedResetCreditsSummary): string {
  return JSON.stringify([
    summary.totalCount,
    summary.isExpiringSoon,
    summary.items.map(({ id, count, expiresAt }) => JSON.stringify([id, count, expiresAt])).sort(),
  ]);
}

export function redFingerprint(
  driver: string,
  announcement: QuotaResetAnnouncement | undefined,
  forcedRefreshes: readonly ForcedRefreshItem[],
): string {
  return JSON.stringify([
    driver,
    announcement?.scheduledReset?.id,
    announcement?.scheduledReset?.scheduledFor,
    announcement?.activeWatch?.id,
    announcement?.latestReset?.id,
    forcedRefreshes.map(({ id }) => id).sort(),
  ]);
}

function readState(): Record<string, unknown> {
  try {
    const state: unknown = JSON.parse(window.localStorage.getItem(READ_KEY) ?? "{}");
    if (state && typeof state === "object" && !Array.isArray(state)) {
      return state as Record<string, unknown>;
    }
  } catch {
    // Invalid storage must not suppress reminders.
  }
  return {};
}

export function isQuotaDotRead(key: string, fingerprint: string) {
  return readState()[key] === fingerprint;
}

const listeners = new Set<() => void>();
function notifyReadState() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key === READ_KEY || event.key === null) notifyReadState();
}

export function subscribeQuotaDotRead(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function setQuotaDotRead(key: string, fingerprint: string | null) {
  const state = readState();
  if (fingerprint === null) delete state[key];
  else state[key] = fingerprint;
  try {
    window.localStorage.setItem(READ_KEY, JSON.stringify(state));
  } catch {
    return false;
  }
  notifyReadState();
  return true;
}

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

export function formatChineseCountdown(
  targetAt: number | null | undefined,
  now: number,
): string | null {
  if (targetAt === null || targetAt === undefined || !Number.isFinite(targetAt)) return null;
  const remaining = targetAt - now;
  if (remaining <= 0) return "即将";
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((remaining % HOUR_MS) / MINUTE_MS);
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  if (hours > 0) return `${hours}时${minutes > 0 ? `${minutes}分` : ""}`;
  return `${Math.max(1, minutes)}分`;
}

export function formatExactDateTime(
  ts: number | null | undefined,
  timeZone?: string,
): string | null {
  if (ts === null || ts === undefined || !Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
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
          isExpiringSoon: expiresAt !== null && expiresAt - now < EXPIRING_SOON_MS,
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
        label: quotaCopy.credits,
        accountLabel: accLabel,
        count: credits.availableCount,
        expiresAt,
        isExpiringSoon: expiresAt !== null && expiresAt - now < EXPIRING_SOON_MS,
      });
    }
  }

  items.sort(
    (a, b) => (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER),
  );

  return {
    totalCount,
    earliestExpiresAt,
    isExpiringSoon: earliestExpiresAt !== null && earliestExpiresAt - now < EXPIRING_SOON_MS,
    items,
  };
}

// Once a configured reminder has been shown, its deadline must not dismiss it.
export function rememberForcedRefreshes(items: readonly ForcedRefreshItem[]) {
  try {
    const ids = JSON.stringify(items.map((item) => item.id).sort());
    const previous = window.localStorage.getItem(REMINDER_KEY) ?? "[]";
    if (ids !== previous) window.localStorage.setItem(REMINDER_KEY, ids);
  } catch {
    // Storage may be unavailable in restricted browsers.
  }
}

/**
 * Reads user-configured upcoming forced (non-bankable) quota refreshes from localStorage key
 * `ql.forcedRefreshes`, formatted as JSON array:
 * `[{ "driver": "codex" | "antigravity" | "claudeAgent", "at": "2026-12-25T00:00:00+08:00", "note": "可选说明" }]`
 */
export function collectUpcomingForcedRefreshes(
  driver: string | null,
  now: number,
): readonly ForcedRefreshItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FORCED_REFRESH_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const saved: unknown = JSON.parse(window.localStorage.getItem(REMINDER_KEY) ?? "[]");
    const pending = new Set<unknown>(Array.isArray(saved) ? saved : []);
    const results: ForcedRefreshItem[] = [];
    const occurrences = new Map<string, number>();
    for (let i = 0; i < parsed.length; i += 1) {
      const entry: unknown = parsed[i];
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const entryDriver = typeof rec.driver === "string" ? rec.driver.trim() : "";
      if (
        !entryDriver ||
        (driver && entryDriver !== "*" && entryDriver.toLowerCase() !== driver.toLowerCase())
      )
        continue;
      const atRaw = typeof rec.at === "string" || typeof rec.at === "number" ? rec.at : null;
      const ts = typeof atRaw === "number" ? atRaw : atRaw ? Date.parse(atRaw) : Number.NaN;
      if (!Number.isFinite(ts)) continue;
      const base = JSON.stringify([entryDriver, ts, typeof rec.id === "string" ? rec.id : null]);
      const index = occurrences.get(base) ?? 0;
      occurrences.set(base, index + 1);
      const id = `${base}:${index}`;
      if (ts <= now && !pending.has(id)) continue;
      results.push({
        id,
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
