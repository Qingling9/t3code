import "~/index.css";
import { EnvironmentId, type DesktopUpdateState } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import type { UpdateEverythingMachine } from "../components/sidebar/updateEverything.logic";
import type { ServerUpdateOutcome, ServerUpdateTarget } from "../components/ServerUpdateAction";
import { QhSettingsView } from "./QhSettings";

function setup(status: DesktopUpdateState["status"] = "available") {
  const latest = "0.1.17-qh.15";
  const current = status === "up-to-date" ? latest : "0.1.17-qh.14";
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
    await expect.element(screen.getByText(/v0\.1\.18/)).toBeVisible();
    expect(upstream).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/pingdotgg/t3code/releases/latest",
      expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
    );
    await userEvent.click(align);
    await vi.waitFor(() => expect(state.install).toHaveBeenCalledOnce());
    expect(state.remote).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ serverLabel: "Laptop", targetVersion: "0.1.17-qh.15" }),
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
    state.download.mockResolvedValueOnce("0.1.17-qh.16");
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
    await userEvent.click(screen.getByRole("button", { name: "一键对齐" }));
    await vi.waitFor(() => expect(state.remote).toHaveBeenCalledOnce());
    expect(state.download).not.toHaveBeenCalled();
    expect(state.install).not.toHaveBeenCalled();
  });
});
