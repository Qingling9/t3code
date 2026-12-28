import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { UsageResetCreditsSummary } from "./UsageResetCreditsSummary";
import { FORCED_REFRESH_STORAGE_KEY, quotaCopy } from "./quotaResetUtils";

it("rechecks stale reminders at their deadlines, on resume, and after an offline refresh", async () => {
  const origin = Date.parse("2026-12-20T00:00:00Z");
  const iso = (ms: number) => new Date(origin + ms).toISOString();
  using _clock = fakeTimers({ now: origin });
  const config = JSON.stringify([{ driver: "*", at: iso(5000), note: "custom alert" }]);
  using _storage = stubGlobal("localStorage", {
    getItem: (key: string) => (key === FORCED_REFRESH_STORAGE_KEY ? config : null),
  });
  const notice = {
    id: "n",
    text: "scheduled alert",
    author: "",
    announcedAt: iso(0),
    url: "https://example.org/",
  };
  const source = {
    checkedAt: iso(0),
    sourceUrl: notice.url,
    scheduledReset: { ...notice, resetType: "full", status: "scheduled", scheduledFor: iso(1500) },
    activeWatch: { ...notice, id: "w", text: "watch alert", expiresAt: iso(2500) },
    latestReset: {
      ...notice,
      id: "past",
      text: "historical alert",
      resetType: "full",
      announcedAt: iso(-1000),
    },
  };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ codex: { ...source, error: "offline" }, antigravity: source }),
    )
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ codex: source, antigravity: source }));
  using _fetch = stubGlobal("fetch", request);
  const pool = { driver: ProviderDriverKind.make("codex"), windows: [], accounts: [] };
  await using screen = await render(
    <UsageResetCreditsSummary pool={pool} now={origin} />,
    // Isolate quota timeouts from router and locale loading.
    { router: false, locale: false },
  );
  const content = () => screen.container.textContent;
  const refresh = () => {
    const button = screen.getByRole("button", { name: quotaCopy.refresh }).element();
    if (!(button instanceof HTMLButtonElement)) throw new Error("Missing refresh button");
    return act(() => button.click());
  };
  await expect.element(screen.getByText("scheduled alert")).toBeInTheDocument();
  expect(content()).toContain("watch alert");
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(content()).not.toContain("scheduled alert");
  expect(content()).toContain("watch alert");
  vi.setSystemTime(origin + 4000);
  await act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(content()).not.toContain("watch alert");
  expect(content()).toContain("custom alert");
  vi.setSystemTime(origin + 6000);
  await refresh();
  expect(content()).not.toContain("custom alert");
  expect(content()).toContain(quotaCopy.unavailable);
  await refresh();
  await expect.element(screen.getByText(quotaCopy.unavailable)).not.toBeInTheDocument();
  expect(content()).not.toContain("scheduled alert");
  expect(content()).not.toContain("watch alert");
  expect(content()).toContain("historical alert");
  expect(content()).toContain(quotaCopy.read);
  expect(content()).not.toContain(quotaCopy.remind);
  await screen.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
