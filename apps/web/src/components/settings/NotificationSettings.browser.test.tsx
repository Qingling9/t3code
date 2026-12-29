import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render, stubGlobal } from "../../../test/render";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { NotificationSettings } from "./NotificationSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";

function configure(mode: "off" | "notifications") {
  const previous = getClientSettings();
  __setClientSettingsForTests({ ...previous, notificationMode: mode });
  return {
    [Symbol.dispose]() {
      __setClientSettingsForTests(previous);
      removeLocalStorageItem("qh.notifyPending.v1");
    },
  };
}

function renderSettings(locale: "en" | "zh") {
  return render(
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <NotificationSettings />
    </SettingsScopeProvider>,
    { locale },
  );
}

it("lets Windows users opt out across launches and re-enable pending alerts without changing the T3 schema", async () => {
  const requestPermission = vi.fn(async () => "granted");
  using _settings = configure("off");
  using _notifications = stubGlobal("Notification", { permission: "granted", requestPermission });
  using _desktop = stubGlobal("desktopBridge", {
    setClientSettings: async () => {},
    getClientPlatform: () => "win32",
    canShowNotificationBanner: async () => true,
  });
  const name = "会话通知";
  {
    await using screen = await renderSettings("zh");
    const mode = screen.getByRole("combobox", { name });
    await expect.element(mode).toHaveTextContent("仅审批和回复");
    await mode.click();
    await page.getByRole("option", { name: "关闭", exact: true }).click();
    await expect.element(mode).toHaveTextContent("关闭");
    expect(requestPermission).not.toHaveBeenCalled();
  }
  {
    await using screen = await renderSettings("zh");
    const mode = screen.getByRole("combobox", { name });
    await expect.element(mode).toHaveTextContent("关闭");
    await mode.click();
    await page.getByRole("option", { name: "仅审批和回复" }).click();
    await expect.element(mode).toHaveTextContent("仅审批和回复");
    expect(getClientSettings().notificationMode).toBe("off");
  }
  {
    await using screen = await renderSettings("zh");
    await expect.element(screen.getByRole("combobox", { name })).toHaveTextContent("仅审批和回复");
  }
});

it("respects an existing notification mode and keeps browser choices unchanged", async () => {
  using _settings = configure("notifications");
  using _desktop = stubGlobal("desktopBridge", undefined);
  await using screen = await renderSettings("en");
  const mode = screen.getByRole("combobox", { name: "Thread notifications" });
  await expect.element(mode).toHaveTextContent("Notifications only");
  await mode.click();
  await expect.element(page.getByRole("option", { name: "Off" })).toBeInTheDocument();
  await expect
    .element(page.getByRole("option", { name: "Only approvals and replies" }))
    .not.toBeInTheDocument();
  expect(getClientSettings().notificationMode).toBe("notifications");
});
