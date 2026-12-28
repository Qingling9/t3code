import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  bankedFingerprint,
  collectBankedResetCredits,
  collectUpcomingForcedRefreshes,
  currentAnnouncement,
  FORCED_REFRESH_STORAGE_KEY,
  isQuotaDotRead,
  redFingerprint,
  setQuotaDotRead,
  type QuotaResetAnnouncement,
} from "./quotaResetUtils";

const start = Date.parse("2026-12-20T00:00:00Z");
const day = 86_400_000;
const iso = (offset: number) => new Date(start + offset * day).toISOString();
const notice = {
  id: "alert",
  announcedAt: iso(0),
  text: "",
  url: "https://example.org/",
  author: "",
};
const feed: QuotaResetAnnouncement = {
  sourceUrl: notice.url,
  checkedAt: iso(0),
  scheduledReset: { ...notice, status: "scheduled", scheduledFor: iso(1), resetType: "full" },
  activeWatch: { ...notice, id: "watch", expiresAt: iso(2) },
  latestReset: { ...notice, id: "past", announcedAt: iso(-1), resetType: "full" },
};

function storage() {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  vi.stubGlobal("window", { localStorage });
  return localStorage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("drops expired announcements even on a stale feed, while preserving later cycles and history", () => {
  expect(currentAnnouncement(feed, start + day)).toMatchObject({
    scheduledReset: null,
    activeWatch: feed.activeWatch,
    latestReset: feed.latestReset,
  });
  expect(currentAnnouncement({ ...feed, error: "offline" }, start + 2 * day)).toMatchObject({
    scheduledReset: null,
    activeWatch: null,
    latestReset: feed.latestReset,
  });
  const landed = { ...notice, announcedAt: iso(0.5), resetType: "full" };
  expect(currentAnnouncement({ ...feed, latestReset: landed }, start + day / 2)).toMatchObject({
    scheduledReset: null,
    activeWatch: null,
  });
  const later = {
    ...notice,
    announcedAt: iso(1),
    scheduledFor: iso(3),
    status: "scheduled",
    resetType: "full",
  };
  expect(
    currentAnnouncement(
      {
        ...feed,
        scheduledReset: later,
        latestReset: landed,
        activeWatch: { ...notice, announcedAt: iso(1) },
      },
      start + day,
    ),
  ).toMatchObject({
    scheduledReset: later,
    activeWatch: { announcedAt: iso(1) },
  });
});

it("keeps a read subset quiet across refreshes and upgrades without swallowing a new alert", () => {
  const store = storage();
  const key = "red:codex";
  store.setItem(
    FORCED_REFRESH_STORAGE_KEY,
    JSON.stringify([
      { driver: "*", at: iso(1) },
      { driver: "codex", at: iso(3) },
    ]),
  );
  const all = collectUpcomingForcedRefreshes("codex", start);
  store.setItem("ql.quotaPendingForced.v1", JSON.stringify(all.map((item) => item.id)));
  const later = collectUpcomingForcedRefreshes("codex", start + day);
  expect(later.map((item) => item.at)).toEqual([start + 3 * day]);
  const old = JSON.stringify([
    "codex",
    "alert",
    iso(1),
    "watch",
    "past",
    all.map((item) => item.id),
  ]);
  setQuotaDotRead(key, old);
  const live = currentAnnouncement(feed, start + day);
  const remaining = redFingerprint("codex", live, later);
  expect(isQuotaDotRead(key, remaining)).toBe(true);
  setQuotaDotRead(key, remaining);
  expect(
    isQuotaDotRead(key, redFingerprint("codex", currentAnnouncement(feed, start + 2 * day), later)),
  ).toBe(true);
  expect(
    isQuotaDotRead(
      key,
      redFingerprint(
        "codex",
        {
          ...feed,
          scheduledReset: null,
          activeWatch: { ...notice, id: "watch", announcedAt: iso(3) },
        },
        later,
      ),
    ),
  ).toBe(false);
  setQuotaDotRead(key, null);
  expect(isQuotaDotRead(key, remaining)).toBe(false);
});

it("expires individual credits once, retaining undated grants and warning again for a different expiring credit", () => {
  storage();
  const option = (creditId: string, expiresAt?: string) => ({
    creditId,
    label: creditId,
    description: "",
    availableCount: 1,
    expiresAt,
  });
  const account = {
    key: "a",
    driver: ProviderDriverKind.make("codex"),
    displayName: null,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
  } as const;
  const pool: LimitPool = {
    driver: account.driver,
    windows: [],
    accounts: [
      {
        ...account,
        limits: {
          checkedAt: iso(0),
          windows: [],
          resetCredits: {
            availableCount: 3,
            nextExpiresAt: iso(1),
            options: [option("first", iso(1)), option("second", iso(10)), option("undated")],
          },
        },
      },
      {
        ...account,
        key: "b",
        limits: {
          checkedAt: iso(0),
          windows: [],
          resetCredits: { availableCount: 1, nextExpiresAt: iso(1) },
        },
      },
    ],
  };
  const credits = (days: number) => collectBankedResetCredits(pool, start + day * days);
  const key = "banked:codex";
  expect(credits(0).totalCount).toBe(4);
  setQuotaDotRead(key, bankedFingerprint(credits(0)));
  expect(credits(1)).toMatchObject({
    totalCount: 2,
    earliestExpiresAt: start + 10 * day,
    isExpiringSoon: false,
  });
  expect(isQuotaDotRead(key, bankedFingerprint(credits(1)))).toBe(true);
  expect(isQuotaDotRead(key, bankedFingerprint(credits(4)))).toBe(false);
  expect(credits(10)).toMatchObject({
    totalCount: 1,
    earliestExpiresAt: null,
    isExpiringSoon: false,
  });
});
