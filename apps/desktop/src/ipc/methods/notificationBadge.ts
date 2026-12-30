import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ElectronApp from "../../electron/ElectronApp.ts";
import { canShowWindowsNotification } from "../../electron/WindowsNotificationState.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  CAN_SHOW_NOTIFICATION_BANNER_CHANNEL,
  SET_NOTIFICATION_BADGE_CHANNEL,
  THREAD_BANNER_CHANNEL,
} from "../channels.ts";

const ThreadBanner = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{16}$/)),
  content: Schema.NullOr(
    Schema.Struct({
      title: Schema.String.check(Schema.isMaxLength(256)),
      body: Schema.String.check(Schema.isMaxLength(1024)),
    }),
  ),
});

// Only the trusted main renderer can call these methods. Keep the Electron object
// when Windows moves the banner to Action Center. close() can still retire it there.
function windowsThreadBanners() {
  const tracked = new Map<string, Electron.Notification>();
  let owner: Electron.WebContents | undefined;
  const clear = () => {
    owner?.removeListener("destroyed", clear);
    owner?.removeListener("did-navigate", clear);
    owner = undefined;
    const notifications = [...tracked.values()];
    tracked.clear();
    for (const notification of notifications) notification.close();
  };
  const update = (input: typeof ThreadBanner.Type, senderId: number) => {
    if (owner && owner.id !== senderId) return false;
    const { id } = input;
    if (input.content === null) {
      const previous = tracked.get(id);
      tracked.delete(id);
      previous?.close();
      return true;
    }
    if (tracked.has(id) || !Electron.Notification.isSupported()) return false;
    const sender = Electron.webContents.fromId(senderId);
    if (!sender || sender.isDestroyed()) return false;
    if (!owner) {
      owner = sender;
      sender.once("destroyed", clear);
      sender.once("did-navigate", clear);
    }
    const notification = new Electron.Notification({
      id,
      title: input.content.title,
      body: input.content.body,
      silent: true,
    });
    const finish = (action: "click" | "error" | "close") => {
      if (tracked.get(id) !== notification) return;
      tracked.delete(id);
      if (!sender.isDestroyed()) sender.send(THREAD_BANNER_CHANNEL, id, action);
    };
    notification.once("click", () => finish("click"));
    notification.once("failed", () => finish("error"));
    notification.once("close", ({ reason }) => {
      if (reason === "userCanceled" || reason === "applicationHidden") finish("close");
    });
    tracked.set(id, notification);
    try {
      notification.show();
      return true;
    } catch {
      tracked.delete(id);
      return false;
    }
  };
  return { clear, update };
}

const NotificationBadge = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
  image: Schema.NullOr(
    Schema.String.check(
      Schema.isMaxLength(16_384),
      Schema.isPattern(/^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i),
    ),
  ),
});

function applyNotificationBadge(
  platform: NodeJS.Platform,
  { count, image }: typeof NotificationBadge.Type,
): void {
  try {
    if (platform === "win32") {
      const overlay = count > 0 && image ? Electron.nativeImage.createFromDataURL(image) : null;
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          window.setOverlayIcon(
            overlay?.isEmpty() ? null : overlay,
            count > 0
              ? Electron.app.getLocale().startsWith("zh")
                ? `${count} 个会话待处理`
                : `${count} conversations need your attention`
              : "",
          );
        }
      }
    } else if (platform === "darwin" || platform === "linux") {
      Electron.app.setBadgeCount(Electron.BrowserWindow.getFocusedWindow() ? 0 : count);
    }
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not update notification badge", error));
  }
}

export const installNotificationBadge = Effect.fn("desktop.ipc.installNotificationBadge")(
  function* () {
    const ipc = yield* DesktopIpc.DesktopIpc;
    const app = yield* ElectronApp.ElectronApp;
    const platform = yield* HostProcess.Platform;
    const banners = windowsThreadBanners();
    if (platform === "win32") {
      yield* ipc.handle(
        DesktopIpc.makeIpcMethod({
          channel: THREAD_BANNER_CHANNEL,
          payload: ThreadBanner,
          result: Schema.Boolean,
          handler: (input, event) =>
            Effect.sync(() => event !== undefined && banners.update(input, event.sender.id)),
        }),
      );
    }
    const dismissNotifications = () => {
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(SET_NOTIFICATION_BADGE_CHANNEL);
      }
    };
    const clear = () => {
      banners.clear();
      applyNotificationBadge(platform, { count: 0, image: null });
      dismissNotifications();
    };
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: CAN_SHOW_NOTIFICATION_BANNER_CHANNEL,
        payload: Schema.UndefinedOr(Schema.Boolean),
        result: Schema.Boolean,
        handler: (retry) => {
          if (platform !== "win32") return Effect.succeed(true);
          const check = Effect.promise(canShowWindowsNotification);
          // Only the renderer with queued alerts requests another check. No idle polling.
          return retry ? Effect.delay(check, "2 seconds") : check;
        },
      }),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SET_NOTIFICATION_BADGE_CHANNEL,
        payload: NotificationBadge,
        result: Schema.Void,
        handler: (badge) =>
          Effect.sync(() => {
            if (
              platform !== "win32" &&
              badge.count > 0 &&
              Electron.BrowserWindow.getFocusedWindow()
            )
              clear();
            else applyNotificationBadge(platform, badge);
          }),
      }),
    );
    // Focusing a Windows window neither answers a request nor acknowledges a banner.
    if (platform !== "win32") yield* app.on("browser-window-focus", clear);
    yield* app.on("before-quit", clear);
    yield* Effect.addFinalizer(() => Effect.sync(clear));
  },
);
