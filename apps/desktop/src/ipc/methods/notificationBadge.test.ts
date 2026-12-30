import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { beforeEach, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";

const native = vi.hoisted(() => ({
  probe: vi.fn(async () => true),
  setBadgeCount: vi.fn(),
  setOverlayIcon: vi.fn(),
  isDestroyed: vi.fn(() => false),
  getFocusedWindow: vi.fn(() => null as object | null),
  image: { isEmpty: vi.fn(() => false) },
  createFromDataURL: vi.fn(),
  webContents: {
    id: 1,
    isDestroyed: vi.fn(() => false),
    send: vi.fn(),
    once: vi.fn(),
    removeListener: vi.fn(),
  },
  banner: vi.fn(),
  listeners: new Map<string, () => void>(),
}));
vi.mock("../../electron/WindowsNotificationState.ts", () => ({
  canShowWindowsNotification: native.probe,
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    webContents: { fromId: (id: number) => (id === 1 ? native.webContents : undefined) },
    Notification: class extends EventEmitter {
      static isSupported() {
        return true;
      }
      show = vi.fn();
      close = vi.fn();
      constructor(options: unknown) {
        super();
        native.banner(this, options);
      }
    },
    app: {
      setBadgeCount: native.setBadgeCount,
      getLocale: () => "zh-CN",
      on: (event: string, listener: () => void) => native.listeners.set(event, listener),
      removeListener: (event: string) => native.listeners.delete(event),
    },
    BrowserWindow: {
      getFocusedWindow: native.getFocusedWindow,
      getAllWindows: () => [native],
    },
    nativeImage: { createFromDataURL: native.createFromDataURL },
  };
});

import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { installNotificationBadge } from "./notificationBadge.ts";

const badge = { count: 2, image: "data:image/png;base64,aGVsbG8=" };

beforeEach(() => {
  vi.clearAllMocks();
  native.getFocusedWindow.mockReturnValue(null);
  native.isDestroyed.mockReturnValue(false);
  native.image.isEmpty.mockReturnValue(false);
  native.createFromDataURL.mockReturnValue(native.image);
  native.setBadgeCount.mockImplementation(() => true);
  native.listeners.clear();
});

it.effect("keeps the Windows pending count on focus and clears on resolution or quit", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installNotificationBadge();
        const handler = handlers.get("desktop:set-notification-badge")!;
        const event = { sender: { id: 1 } };
        const check = handlers.get("desktop:can-show-notification-banner")!;
        native.probe.mockResolvedValueOnce(false);
        expect(yield* Effect.promise(() => Promise.resolve(check(event, undefined)))).toBe(false);
        const retry = Promise.resolve(check(event, true));
        yield* TestClock.adjust("1 second");
        expect(native.probe).toHaveBeenCalledTimes(1);
        yield* TestClock.adjust("1 second");
        expect(yield* Effect.promise(() => retry)).toBe(true);
        expect(native.probe).toHaveBeenCalledTimes(2);
        native.getFocusedWindow.mockReturnValue({});
        native.createFromDataURL.mockReturnValue(native.image);
        yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
        expect(native.setOverlayIcon).toHaveBeenLastCalledWith(native.image, "2 个会话待处理");
        native.listeners.get("browser-window-focus")?.();
        expect(native.webContents.send).not.toHaveBeenCalled();
        expect(native.setOverlayIcon).toHaveBeenCalledTimes(1);
        yield* Effect.promise(() => Promise.resolve(handler(event, { count: 0, image: null })));
        expect(native.setOverlayIcon).toHaveBeenLastCalledWith(null, "");
        yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
        native.listeners.get("before-quit")!();
        expect(native.setOverlayIcon).toHaveBeenLastCalledWith(null, "");
        expect(native.setBadgeCount).not.toHaveBeenCalled();
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provide([
        ElectronApp.layer,
        DesktopIpc.layerTest({
          handle: (channel, handler) => {
            handlers.set(channel, handler);
          },
          removeHandler: (channel) => {
            handlers.delete(channel);
          },
          on: vi.fn(),
          removeAllListeners: vi.fn(),
        }),
      ]),
    );
    expect(handlers.size).toBe(0);
    expect(native.listeners.size).toBe(0);
  }),
);

it.effect("keeps timed-out Windows banners addressable and withdraws only the handled item", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installNotificationBadge();
        const channel = "desktop:thread-banner";
        const handler = handlers.get(channel)!;
        const content = { title: "Input needed", body: "Example" };
        const change = (id: string, text: typeof content | null, owner = 1) =>
          Effect.promise(() =>
            Promise.resolve(handler({ sender: { id: owner } }, { id, content: text })),
          );
        const a = "aaaaaaaaaaaaaaaa";
        const b = "bbbbbbbbbbbbbbbb";
        const c = "cccccccccccccccc";
        expect(yield* change(a, content)).toBe(true);
        expect(yield* change(a, content)).toBe(false);
        expect(yield* change(b, content)).toBe(true);
        const [first, options] = native.banner.mock.calls[0]!;
        const [second] = native.banner.mock.calls[1]!;
        expect(options).toEqual({ id: a, ...content, silent: true });
        expect(first.show).toHaveBeenCalledOnce();
        first.emit("close", { reason: "timedOut" });
        expect(native.webContents.send).not.toHaveBeenCalled();
        expect(yield* change(a, null, 2)).toBe(false);
        expect(first.close).not.toHaveBeenCalled();
        expect(yield* change(a, null)).toBe(true);
        expect(yield* change(a, null)).toBe(true);
        expect(first.close).toHaveBeenCalledOnce();
        first.emit("click");
        expect(native.webContents.send).not.toHaveBeenCalled();
        expect(second.close).not.toHaveBeenCalled();
        second.emit("click");
        expect(native.webContents.send).toHaveBeenCalledWith(channel, b, "click");
        expect(yield* change(c, content)).toBe(true);
        const [third] = native.banner.mock.calls[2]!;
        third.emit("close", { reason: "userCanceled" });
        expect(native.webContents.send).toHaveBeenCalledWith(channel, c, "close");
        expect(yield* change(a, content)).toBe(true);
        const [fourth] = native.banner.mock.calls[3]!;
        fourth.emit("failed", {}, "test");
        expect(native.webContents.send).toHaveBeenCalledWith(channel, a, "error");
        expect(yield* change(b, content)).toBe(true);
        const [last] = native.banner.mock.calls[4]!;
        native.listeners.get("before-quit")!();
        expect(last.close).toHaveBeenCalledOnce();
        expect(third.close).not.toHaveBeenCalled();
        expect(fourth.close).not.toHaveBeenCalled();
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provide([
        ElectronApp.layer,
        DesktopIpc.layerTest({
          handle: (channel, handler) => {
            handlers.set(channel, handler);
          },
          removeHandler: (channel) => {
            handlers.delete(channel);
          },
          on: vi.fn(),
          removeAllListeners: vi.fn(),
        }),
      ]),
    );
    expect(handlers.size).toBe(0);
    expect(native.listeners.size).toBe(0);
  }),
);

it.effect("validates IPC and clears on native focus, quit, and disposal", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installNotificationBadge();
        const handler = handlers.get("desktop:set-notification-badge")!;
        const event = { sender: { id: 1 } };
        for (const invalid of [
          { ...badge, count: -1 },
          { ...badge, count: 0.5 },
          { ...badge, count: Infinity },
          { ...badge, image: "https://example.com/icon.png" },
          { ...badge, image: `data:image/png;base64,${"a".repeat(16_384)}` },
        ]) {
          yield* Effect.promise(() => expect(handler(event, invalid)).rejects.toBeDefined());
        }
        expect(native.setBadgeCount).not.toHaveBeenCalled();
        yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(2);
        native.listeners.get("browser-window-focus")!();
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
        expect(native.webContents.send).toHaveBeenCalledWith("desktop:set-notification-badge");
        native.getFocusedWindow.mockReturnValue({});
        yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
        expect(native.webContents.send).toHaveBeenCalledTimes(2);
        yield* Effect.promise(() => Promise.resolve(handler(event, { count: 0, image: null })));
        expect(native.webContents.send).toHaveBeenCalledTimes(2);
        native.getFocusedWindow.mockReturnValue(null);
        yield* Effect.promise(() => Promise.resolve(handler(event, badge)));
        native.listeners.get("before-quit")!();
        expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
      }),
    ).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provide([
        ElectronApp.layer,
        DesktopIpc.layerTest({
          handle: (channel, handler) => {
            handlers.set(channel, handler);
          },
          removeHandler: (channel) => {
            handlers.delete(channel);
          },
          on: vi.fn(),
          removeAllListeners: vi.fn(),
        }),
      ]),
    );
    expect(native.setBadgeCount).toHaveBeenLastCalledWith(0);
    expect(native.listeners.size).toBe(0);
    expect(handlers.size).toBe(0);
  }),
);
