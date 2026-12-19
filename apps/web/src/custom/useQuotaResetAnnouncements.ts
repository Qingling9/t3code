import { minuteTick } from "@t3tools/client-runtime/clock";
import { QuotaResetStatusResponse } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { toastManager } from "../components/ui/toast";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";
import {
  announcementForDriver,
  collectUpcomingForcedRefreshes,
  FORCED_REFRESH_STORAGE_KEY,
  rememberForcedRefreshes,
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
  readonly data: QuotaResetStatusResponse | null;
  readonly forced: readonly ForcedRefreshItem[];
  readonly loading: boolean;
  readonly failed: boolean;
} = { data: null, loading: false, failed: false, forced: [] };

function publish(next: typeof state) {
  state = next;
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

function syncForcedRefreshes() {
  let config: string | null;
  try {
    config = window.localStorage.getItem(FORCED_REFRESH_STORAGE_KEY);
  } catch {
    return;
  }
  if (config === forcedConfig) return;
  forcedConfig = config;
  const forced = collectUpcomingForcedRefreshes(null, Date.now());
  rememberForcedRefreshes(forced);
  publish({ ...state, forced });
}

function onStorage(event: StorageEvent) {
  if (event.key === FORCED_REFRESH_STORAGE_KEY || event.key === null) syncForcedRefreshes();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    syncForcedRefreshes();
    window.addEventListener("storage", onStorage);
    stopClock = minuteTick.subscribe(syncForcedRefreshes);
    void load(false);
    timer = window.setInterval(() => void load(false), 30 * 60_000);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      stopClock?.();
    }
  };
}

const snapshot = () => state;
const refresh = () => load(true);

export function useQuotaResetAnnouncements() {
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

export function useResetNotices(driver: string) {
  const { data, loading, failed, refresh, forced: configured } = useQuotaResetAnnouncements();
  const forced = configured.filter(
    (item) => item.driver === "*" || item.driver.toLowerCase() === driver.toLowerCase(),
  );
  const announcement = announcementForDriver(driver, data);
  const red = useQuotaDotRead(`red:${driver}`, redFingerprint(driver, announcement, forced));
  const notices = [
    announcement?.scheduledReset,
    announcement?.activeWatch,
    announcement?.latestReset,
  ];
  return {
    announcement,
    forced,
    red,
    loading,
    refresh,
    failed: (driver === "codex" || driver === "antigravity") && (failed || !!announcement?.error),
    hasNotices: forced.length > 0 || notices.some(Boolean),
    appliesToAll: notices.some((item) => item?.scope === "all"),
  };
}
