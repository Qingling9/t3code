import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type DesktopUpdateState } from "@t3tools/contracts/ipc";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../test/render";
import type { UpdateEverythingMachine } from "../components/sidebar/updateEverything.logic";
import type { ServerUpdateOutcome, ServerUpdateTarget } from "../components/ServerUpdateAction";
import { QhSettingsView } from "./QhSettings";
import { QhOfficialNotice, refreshOfficialRelease } from "./QhOfficialNotice";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { QhVersionLabel } from "./CustomBuildStamp";

function isolatedReleases() {
  const keys = ["qh.officialRelease.v1", "qh.dismissedOfficialRelease", "qh.notifyOfficialRelease"];
  const saved = keys.map((key) => localStorage.getItem(key));
  for (const key of keys) localStorage.removeItem(key);
  return {
    [Symbol.dispose]() {
      keys.forEach((key, index) => {
        const value = saved[index];
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      });
    },
  };
}

it("shows the product version by default and the T3 baseline on hover or right-click", async () => {
  using _cache = isolatedReleases();
  localStorage.setItem(
    "qh.officialRelease.v1",
    JSON.stringify({ tag: "v0.1.19", checkedAt: 1_780_000_000_000, failedAt: 0 }),
  );
  await using screen = await render(
    <SharedTooltipProvider>
      <QhVersionLabel version="1.3.0-qh.28" sidebar />
    </SharedTooltipProvider>,
  );
  const stamp = screen.getByRole("button", { name: "青凌 Harness 1.3.0" });
  await expect.element(stamp).toBeVisible();
  expect(stamp.element().textContent).toBe("青凌 Harness 1.3.0");
  await userEvent.hover(stamp);
  await expect.element(page.getByText("v0.1.18", { exact: true })).toBeVisible();
  await expect.element(page.getByText("v0.1.19", { exact: true })).toBeVisible();
  const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
  await act(async () => {
    stamp.element().dispatchEvent(menu);
  });
  expect(menu.defaultPrevented).toBe(true);
  const popup = page.getByRole("dialog", { name: "青凌 Harness 1.3.0" });
  await expect.element(popup).toBeVisible();
  expect(popup.element().textContent).toContain("v0.1.18");
  expect(popup.element().textContent).toContain("v0.1.19");
  expect(popup.element().textContent).toContain("Different from the T3 base");
  await userEvent.keyboard("{Escape}");
  await expect.element(popup).not.toBeInTheDocument();
});

it("reports failed checks even when the last known T3 version matched, retaining copy behavior", async () => {
  using _cache = isolatedReleases();
  localStorage.setItem(
    "qh.officialRelease.v1",
    JSON.stringify({
      tag: "v0.1.18",
      checkedAt: 1_780_000_000_000 - 2000,
      failedAt: 1_780_000_000_000,
    }),
  );
  const copy = vi.fn();
  await using screen = await render(<QhVersionLabel version="1.3.0-qh.28" onCopy={copy} />);
  const button = screen.getByRole("button");
  await userEvent.hover(button);
  await expect.element(page.getByText(/Latest check failed/)).toBeVisible();
  await userEvent.click(button);
  expect(copy).toHaveBeenCalledOnce();
});

function setup(status: DesktopUpdateState["status"] = "available") {
  const latest = "1.0.0-qh.21";
  const current = status === "up-to-date" ? latest : "0.1.17-qh.20";
  const confirm = vi.fn(async (_question: string) => true);
  const download = vi.fn(async () => latest);
  const install = vi.fn(async (_target: string) => true);
  const remote = vi.fn(async (_target: ServerUpdateTarget): Promise<ServerUpdateOutcome> => ({
    status: "updated",
  }));
  const machines: UpdateEverythingMachine[] = (
    [
      ["Desktop", current],
      ["Laptop", "0.1.17-qh.13"],
      ["Other", "0.1.16"],
      ["Offline", "0.1.17-qh.11"],
      ["Guest", "0.1.17-qh.11"],
    ] as const
  ).map(([name, serverVersion]) => ({
    environmentId: EnvironmentId.make(name),
    label: name,
    connected: name !== "Offline",
    hostedByThisApp: name === "Desktop",
    canMaintain: name !== "Guest",
    updateState: { status: "idle" },
    serverConfig: {
      settings: { continueThreadsAfterServerUpdate: false },
      environment: {
        label: name,
        environmentId: EnvironmentId.make(name),
        platform: { os: "windows", arch: "x64" },
        serverVersion,
        capabilities: {
          repositoryIdentity: true,
          serverSelfUpdate: "desktop-managed",
          desktopAppUpdate: true,
        },
      },
    },
  }));
  function Page() {
    const [update, setUpdate] = useState<DesktopUpdateState>({
      enabled: true,
      status,
      channel: "latest",
      currentVersion: current,
      hostArch: "x64",
      appArch: "x64",
      runningUnderArm64Translation: false,
      availableVersion: status === "available" ? latest : null,
      downloadedVersion: null,
      releaseNotes: [],
      omittedReleaseCount: 0,
      downloadPercent: null,
      checkedAt: null,
      message: null,
      errorContext: null,
      canRetry: false,
    });
    return (
      <QhSettingsView
        machines={machines}
        update={update}
        updateRemote={remote}
        desktop={{
          confirm,
          download,
          install,
          check: async () => {
            const next = { ...update, status: "available" as const, availableVersion: latest };
            setUpdate(next);
            return { checked: true, state: next };
          },
        }}
      />
    );
  }
  return { Page, confirm, download, install, remote };
}

describe("QH alignment controls", () => {
  it("checks both channels on demand and updates the local app last, excluding official and ineligible hosts", async () => {
    using _cache = isolatedReleases();
    const state = setup("idle");
    const actualFetch = globalThis.fetch;
    const releaseUrl = "https://api.github.com/repos/pingdotgg/t3code/releases/latest";
    const upstream = vi.fn(async (_url: string, _options?: RequestInit) =>
      Response.json({
        tag_name: "v0.1.18",
        draft: false,
        prerelease: false,
        html_url: "https://github.com/pingdotgg/t3code/releases/tag/v0.1.18",
      }),
    );
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) =>
        input === releaseUrl ? upstream(input, init) : actualFetch(input, init),
      );
    await using screen = await render(<state.Page />);
    const align = screen.getByRole("button", { name: "一键对齐" });
    await expect.element(align).toBeDisabled();
    expect(upstream).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "检查更新" }));
    await expect.element(screen.getByText(/官方最新稳定版 v0\.1\.18/)).toBeVisible();
    expect(upstream).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/pingdotgg/t3code/releases/latest",
      expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
    );
    await userEvent.click(align);
    await vi.waitFor(() => expect(state.install).toHaveBeenCalledOnce());
    expect(state.remote).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ serverLabel: "Laptop", targetVersion: "1.0.0-qh.21" }),
      { quiet: true },
    );
    expect(state.confirm).toHaveBeenCalledWith(expect.stringContaining("Laptop"));
    expect(state.confirm.mock.calls[0]?.[0]).not.toMatch(/Guest|Offline|Other/);
    expect(state.confirm).toHaveBeenCalledBefore(state.download);
    expect(state.download).toHaveBeenCalledBefore(state.remote);
    expect(state.remote).toHaveBeenCalledBefore(state.install);
  });
  it("honors a declined restart, a changed download, and a remote refusal", async () => {
    const state = setup();
    state.confirm.mockResolvedValueOnce(false);
    state.download.mockResolvedValueOnce("1.0.0-qh.22");
    state.remote.mockResolvedValueOnce({ status: "failed", message: "remote offline" });
    await using screen = await render(<state.Page />);
    const align = screen.getByRole("button", { name: "一键对齐" });
    await userEvent.click(align);
    expect(state.download).not.toHaveBeenCalled();
    await userEvent.click(align);
    await expect.element(screen.getByText(/未能下载所选版本/)).toBeVisible();
    expect(state.remote).not.toHaveBeenCalled();
    await userEvent.click(align);
    await expect.element(screen.getByText(/remote offline/)).toBeVisible();
    expect(state.install).not.toHaveBeenCalled();
  });
  it("can bring a remote host up to date without restarting a current local client", async () => {
    const state = setup("up-to-date");
    await using screen = await render(<state.Page />);
    await expect.element(screen.getByText("青凌 Harness 1.0.0", { exact: true })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "一键对齐" }));
    await vi.waitFor(() => expect(state.remote).toHaveBeenCalledOnce());
    expect(state.download).not.toHaveBeenCalled();
    expect(state.install).not.toHaveBeenCalled();
  });
});

describe("QH official release reminders", () => {
  const release = (tag: string) =>
    Response.json({
      tag_name: tag,
      draft: false,
      prerelease: false,
      html_url: "https://github.com/pingdotgg/t3code/releases/tag/" + tag,
    });

  it("checks only in QH, preserves the last good result offline and dismisses only the seen version", async () => {
    using _cache = isolatedReleases();
    const realFetch = globalThis.fetch;
    const upstream = vi
      .fn(async () => release("v0.1.20"))
      .mockResolvedValueOnce(release("v0.1.17"))
      .mockResolvedValueOnce(release("v0.1.18"))
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce(release("v0.1.18"));
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) =>
        input === "https://api.github.com/repos/pingdotgg/t3code/releases/latest"
          ? upstream()
          : realFetch(input, init),
      );
    const qh = <QhOfficialNotice version="1.0.0-qh.21" />;
    await using screen = await render(<QhOfficialNotice version="0.1.17" />);
    expect(upstream).not.toHaveBeenCalled();
    await screen.rerender(qh);
    await vi.waitFor(() =>
      expect(localStorage.getItem("qh.officialRelease.v1")).toContain("v0.1.17"),
    );
    expect(screen.container.querySelector("a")).toBeNull();
    window.dispatchEvent(new Event("focus"));
    expect(upstream).toHaveBeenCalledTimes(1);
    await Promise.all([refreshOfficialRelease(), refreshOfficialRelease()]);
    expect(upstream).toHaveBeenCalledTimes(2);
    const link = screen.getByRole("link", { name: /官方 v0\.1\.18/ });
    await expect.element(link).toHaveAttribute("href", "/settings/qh");
    await refreshOfficialRelease();
    await expect.element(link).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "不再提醒此版本" }));
    await refreshOfficialRelease();
    await expect.element(link).not.toBeInTheDocument();
    await refreshOfficialRelease();
    await expect.element(screen.getByText("T3 官方 v0.1.20 已发布")).toBeVisible();
    await screen.rerender(<QhOfficialNotice version="0.1.20-qh.1" />);
    expect(screen.container.querySelector("a")).toBeNull();
  });

  it("waits six hours, retries a failed check after thirty minutes and stops on unmount", async () => {
    using _cache = isolatedReleases();
    const realFetch = globalThis.fetch;
    const upstream = vi.fn(async () => release("v0.1.20")).mockRejectedValueOnce(Error("offline"));
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) =>
        input === "https://api.github.com/repos/pingdotgg/t3code/releases/latest"
          ? upstream()
          : realFetch(input, init),
      );
    await using screen = await render(<QhOfficialNotice version="0.1.17" />);
    using _timers = fakeTimers();
    const epoch = Date.UTC(2026, 11, 20);
    vi.setSystemTime(epoch);
    localStorage.setItem(
      "qh.officialRelease.v1",
      JSON.stringify({
        tag: "v0.1.17",
        checkedAt: epoch,
        failedAt: 0,
      }),
    );
    await screen.rerender(<QhOfficialNotice version="0.1.17-qh.19" />);
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    await advance(6 * 60 * 60_000 - 1);
    expect(upstream).not.toHaveBeenCalled();
    await advance(1);
    expect(upstream).toHaveBeenCalledTimes(1);
    await advance(30 * 60_000 - 1);
    expect(upstream).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain("v0.1.20");
    await screen.unmount();
    await advance(7 * 60 * 60_000);
    window.dispatchEvent(new Event("focus"));
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("respects the local switch and resumes overdue checks without running the installer", async () => {
    using _cache = isolatedReleases();
    const state = setup("up-to-date");
    const realFetch = globalThis.fetch;
    const upstream = vi.fn(async () => release("v0.1.19"));
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) =>
        input === "https://api.github.com/repos/pingdotgg/t3code/releases/latest"
          ? upstream()
          : realFetch(input, init),
      );
    localStorage.setItem("qh.notifyOfficialRelease", "false");
    await using screen = await render(
      <>
        <state.Page />
        <QhOfficialNotice version="0.1.17-qh.15" />
      </>,
    );
    const toggle = screen.getByRole("switch", { name: "官方新版提醒" });
    expect(upstream).not.toHaveBeenCalled();
    await userEvent.click(toggle);
    await expect.element(screen.getByText("T3 官方 v0.1.19 已发布")).toBeVisible();
    await userEvent.click(toggle);
    await expect.element(screen.getByText("T3 官方 v0.1.19 已发布")).not.toBeInTheDocument();
    using _now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60 * 60_000 + 100);
    window.dispatchEvent(new Event("focus"));
    expect(upstream).toHaveBeenCalledTimes(1);
    await userEvent.click(toggle);
    await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(2));
    expect(state.download).not.toHaveBeenCalled();
    expect(state.remote).not.toHaveBeenCalled();
    expect(state.install).not.toHaveBeenCalled();
  });
});
