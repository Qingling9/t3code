import { minuteTick } from "@t3tools/client-runtime/clock";
import { QuotaResetStatusResponse } from "@t3tools/contracts/usage";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { toastManager } from "../components/ui/toast";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";
import { useNowAfterDeadlines } from "../hooks/useDeadline";
import {
  announcementForDriver,
  collectBankedResetCredits,
  collectUpcomingForcedRefreshes,
  currentAnnouncement,
  FORCED_REFRESH_STORAGE_KEY,
  isQuotaDotRead,
  quotaCopy,
  redFingerprint,
  setQuotaDotRead,
  subscribeQuotaDotRead,
  type ForcedRefreshItem,
} from "./quotaResetUtils";

const path = "/api/custom/quota-reset-status";
const decode = Schema.decodeUnknownSync(QuotaResetStatusResponse);
const listeners = new Set<() => void>();
let timer: number | undefined;
let stopClock: (() => void) | undefined;
let forcedConfig: string | null | undefined;
let state: {
  readonly now: number;
  readonly data: QuotaResetStatusResponse | null;
  readonly forced: readonly ForcedRefreshItem[];
  readonly loading: boolean;
  readonly failed: boolean;
} = { now: 0, data: null, loading: false, failed: false, forced: [] };

function publish(next: typeof state) {
  state = { ...next, now: Date.now() };
  for (const notify of listeners) notify();
}

async function load(force: boolean) {
  if (state.loading) return;
  publish({ ...state, loading: true });
  try {
    const url = window.desktopBridge
      ? resolvePrimaryEnvironmentHttpUrl(path, force ? { refresh: "1" } : undefined)
      : force
        ? path + "?refresh=1"
        : path;
    const token = await readDesktopPrimaryBearerToken();
    const response = await fetch(url, {
      credentials: token ? "omit" : "same-origin",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = decode(await response.json());
    // A restarted proxy may not yet have a cached copy for the unavailable source.
    const data = { ...result };
    for (const driver of ["codex", "antigravity"] as const) {
      const next = result[driver];
      const previous = state.data?.[driver];
      if (
        previous &&
        next.error &&
        !next.scheduledReset &&
        !next.activeWatch &&
        !next.latestReset
      ) {
        data[driver] = { ...previous, error: next.error };
      }
    }
    publish({ ...state, data, loading: false, failed: false });
  } catch {
    publish({ ...state, loading: false, failed: true });
  }
}

function syncClock() {
  let config: string | null;
  try {
    config = window.localStorage.getItem(FORCED_REFRESH_STORAGE_KEY);
  } catch {
    publish(state);
    return;
  }
  const forced =
    config === forcedConfig ? state.forced : collectUpcomingForcedRefreshes(null, Date.now());
  forcedConfig = config;
  publish({ ...state, forced });
}

function onStorage(event: StorageEvent) {
  if (event.key === FORCED_REFRESH_STORAGE_KEY || event.key === null) syncClock();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    syncClock();
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", syncClock);
    window.addEventListener("pageshow", syncClock);
    document.addEventListener("visibilitychange", syncClock);
    stopClock = minuteTick.subscribe(syncClock);
    void load(false);
    timer = window.setInterval(() => void load(false), 30 * 60_000);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", syncClock);
      window.removeEventListener("pageshow", syncClock);
      document.removeEventListener("visibilitychange", syncClock);
      stopClock?.();
    }
  };
}

const snapshot = () => state;
const refresh = () => {
  syncClock();
  return load(true);
};

function useQuotaResetAnnouncements() {
  return { ...useSyncExternalStore(subscribe, snapshot, snapshot), refresh };
}

export function useQuotaDotRead(key: string, fingerprint: string) {
  const read = useSyncExternalStore(
    subscribeQuotaDotRead,
    () => isQuotaDotRead(key, fingerprint),
    () => false,
  );
  function toggle() {
    if (!setQuotaDotRead(key, read ? null : fingerprint)) {
      toastManager.add({ type: "error", title: quotaCopy.storageFailure });
    }
  }
  return { read, toggle };
}

export function useResetNotices(pool: LimitPool, updatedAt = 0) {
  const { driver } = pool;
  const {
    data,
    loading,
    failed,
    refresh,
    forced: configured,
    now: checkedAt,
  } = useQuotaResetAnnouncements();
  const source = announcementForDriver(driver, data);
  const deadlineNow = useNowAfterDeadlines([
    Date.parse(source?.scheduledReset?.scheduledFor ?? ""),
    Date.parse(source?.scheduledReset?.expiresAt ?? ""),
    Date.parse(source?.activeWatch?.expiresAt ?? ""),
    ...configured.map((item) => item.at),
    ...pool.accounts.flatMap(({ limits: { resetCredits } }) => [
      Date.parse(resetCredits?.nextExpiresAt ?? ""),
      ...(resetCredits?.options ?? []).map((option) => Date.parse(option.expiresAt ?? "")),
    ]),
  ]);
  const now = Math.max(deadlineNow, checkedAt, updatedAt);
  const forced = configured.filter(
    (item) =>
      item.at > now && (item.driver === "*" || item.driver.toLowerCase() === driver.toLowerCase()),
  );
  const announcement = currentAnnouncement(source, now);
  const red = useQuotaDotRead(`red:${driver}`, redFingerprint(driver, announcement, forced));
  const notices = [announcement?.scheduledReset, announcement?.activeWatch];
  const hasPending = forced.length > 0 || notices.some(Boolean);
  return {
    now,
    resetCredits: collectBankedResetCredits(pool, now),
    announcement,
    forced,
    red,
    loading,
    refresh,
    failed: (driver === "codex" || driver === "antigravity") && (failed || !!announcement?.error),
    hasPending,
    hasNotices: hasPending || !!announcement?.latestReset,
    appliesToAll: notices.some((item) => item?.scope === "all"),
  };
}
