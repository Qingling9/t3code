import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as NodePath from "@effect/platform-node/NodePath";
import * as FileSystem from "effect/FileSystem";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as DesktopShutdown from "../../app/DesktopShutdown.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as ElectronTheme from "../../electron/ElectronTheme.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import { vi } from "vite-plus/test";
import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import * as GlobalAgents from "../../custom/globalAgents.ts";
import {
  getLocalEnvironmentEnabled,
  setLocalEnvironmentEnabled,
  openQhGlobalAgents,
  getQhProjectGuideRoot,
} from "./localEnvironment.ts";

const layerUnusedLifecycleRuntime = Layer.mergeAll(
  DesktopShutdown.layer,
  DesktopState.layer,
  Layer.succeed(
    DesktopEnvironment.DesktopEnvironment,
    DesktopEnvironment.DesktopEnvironment.of(
      {} as DesktopEnvironment.DesktopEnvironment["Service"],
    ),
  ),
  Layer.mock(DesktopWindow.DesktopWindow, {}),
  Layer.mock(ElectronApp.ElectronApp, {}),
  Layer.mock(ElectronTheme.ElectronTheme, {}),
);

describe("local environment IPC", () => {
  it.effect(
    "allows only an argument-free request from the bundled Windows frontend for global rules",
    () => {
      const environment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        platform: "win32",
        isPackaged: true,
        isDevelopment: false,
        homeDirectory: "C:/User",
      } as DesktopEnvironment.DesktopEnvironment["Service"]);
      let custom = true;
      const frontend = Layer.mock(DesktopCustomFrontend.DesktopCustomFrontend, {
        current: () => (custom ? { assetDirectory: "custom" } : undefined),
      });
      return Effect.gen(function* () {
        using open = vi.spyOn(GlobalAgents, "openGlobalAgents").mockResolvedValue("opened");
        assert.strictEqual(yield* openQhGlobalAgents.handler(undefined), "failed");
        custom = false;
        assert.isTrue(yield* Effect.isFailure(openQhGlobalAgents.handler("D:/other.md")));
        assert.strictEqual(open.mock.calls.length, 0);
        assert.strictEqual(yield* openQhGlobalAgents.handler(undefined), "opened");
        assert.strictEqual(open.mock.calls[0]?.[0], "C:/User");
      }).pipe(Effect.provide(Layer.mergeAll(environment, frontend)));
    },
  );

  it.effect("resolves an explicit local guide only for the bundled host and matching path", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const environment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        platform: "win32",
        isPackaged: true,
        isDevelopment: false,
        path,
        stateDir: "C:/state",
      } as DesktopEnvironment.DesktopEnvironment["Service"]);
      let custom = false;
      const frontend = Layer.mock(DesktopCustomFrontend.DesktopCustomFrontend, {
        current: () => (custom ? { assetDirectory: "custom" } : undefined),
      });
      let configured = "D:/Guides";
      const files = FileSystem.layerNoop({
        stat: () => Effect.succeed({ size: 512n } as FileSystem.File.Info),
        readFileString: (name) =>
          Effect.succeed(
            name.endsWith("environment-id")
              ? "pc\n"
              : JSON.stringify([{ workspaceRoot: "C:/Projects/One", guideRoot: configured }]),
          ),
      });
      const resolve = (environmentId = "pc", workspaceRoot = "C:/Projects/One") =>
        getQhProjectGuideRoot
          .handler({ environmentId, workspaceRoot })
          .pipe(Effect.provide(Layer.mergeAll(environment, frontend, files)));
      assert.strictEqual(yield* resolve(), "D:/Guides");
      assert.isNull(yield* resolve("laptop"));
      assert.isNull(yield* resolve("pc", "C:/Projects/Other"));
      custom = true;
      assert.isNull(yield* resolve());
      custom = false;
      configured = "//nas/share";
      assert.isNull(yield* resolve());
    }).pipe(Effect.provide(NodePath.layerWin32)),
  );

  it.effect("relaunches only when the setting changes and keeps other settings", () => {
    const relaunchReasons: Array<string> = [];
    const layer = Layer.mergeAll(
      DesktopAppSettings.layerTest({
        ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        wslBackendEnabled: true,
      }),
      Layer.mock(DesktopLifecycle.DesktopLifecycle, {
        relaunch: (reason) =>
          Effect.sync(() => {
            relaunchReasons.push(reason);
          }),
      }),
      layerUnusedLifecycleRuntime,
    );
    return Effect.gen(function* () {
      yield* setLocalEnvironmentEnabled.handler(false);
      assert.isFalse(yield* getLocalEnvironmentEnabled.handler());
      yield* setLocalEnvironmentEnabled.handler(false);
      assert.deepEqual(relaunchReasons, ["localEnvironmentEnabled=false"]);

      yield* setLocalEnvironmentEnabled.handler(true);
      assert.isTrue(yield* getLocalEnvironmentEnabled.handler());
      const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
      assert.isTrue((yield* appSettings.get).wslBackendEnabled);
      assert.deepEqual(relaunchReasons, [
        "localEnvironmentEnabled=false",
        "localEnvironmentEnabled=true",
      ]);
    }).pipe(Effect.provide(layer));
  });
});
