import { assert, describe, it } from "@effect/vitest";

import { canShowWindowsNotificationWithApi } from "./WindowsNotificationState.ts";

const screen = { left: -1920, top: -120, right: 0, bottom: 960 };
const fullscreen = { className: "VideoPlayer", screen, clientRect: screen };

function unavailable(): never {
  throw new Error("Native API unavailable");
}

describe("Windows notification interruptions", () => {
  it("respects shell restrictions even when foreground geometry is unavailable", () => {
    for (const state of [1, 2, 3, 4, 6, 7]) {
      assert.isFalse(
        canShowWindowsNotificationWithApi({ queryState: () => state, readForeground: unavailable }),
      );
    }
  });

  it("suppresses borderless fullscreen on a secondary monitor even if the shell allows it", () => {
    assert.isFalse(
      canShowWindowsNotificationWithApi({ queryState: () => 5, readForeground: () => fullscreen }),
    );
  });

  it("keeps notifications for maximized windows that leave the taskbar visible and for the desktop", () => {
    const maximized = {
      ...fullscreen,
      clientRect: { ...screen, bottom: screen.bottom - 40 },
    };
    const desktop = { ...fullscreen, className: "WorkerW" };
    const maximizedWithHiddenTaskbar = { ...fullscreen, maximizedWithCaption: true };
    for (const window of [maximized, maximizedWithHiddenTaskbar, desktop]) {
      assert.isTrue(
        canShowWindowsNotificationWithApi({ queryState: () => 5, readForeground: () => window }),
      );
    }
  });

  it("checks fullscreen independently and leaves unknown states to the native toast policy", () => {
    assert.isFalse(
      canShowWindowsNotificationWithApi({
        queryState: unavailable,
        readForeground: () => fullscreen,
      }),
    );
    assert.isTrue(
      canShowWindowsNotificationWithApi({
        queryState: () => undefined,
        readForeground: unavailable,
      }),
    );
  });
});
