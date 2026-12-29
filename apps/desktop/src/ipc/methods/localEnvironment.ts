import { QhConversationImport } from "@t3tools/contracts/ipc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import { localDirectory, openGlobalAgents } from "../../custom/globalAgents.ts";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod, makeSyncIpcMethod } from "../DesktopIpc.ts";

export const getLocalEnvironmentEnabled = makeSyncIpcMethod({
  channel: IpcChannels.GET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.localEnvironment.getEnabled")(function* () {
    const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
    return (yield* appSettings.get).localEnvironmentEnabled;
  }),
});

export const setLocalEnvironmentEnabled = makeIpcMethod({
  channel: IpcChannels.SET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.localEnvironment.setEnabled")(function* (enabled) {
    const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
    const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
    const change = yield* appSettings.setLocalEnvironmentEnabled(enabled);
    if (change.changed) {
      yield* lifecycle.relaunch(`localEnvironmentEnabled=${enabled}`);
    }
  }),
});

// A background service sharing this app's T3 home records its environment ID in the same state dir.
export const getHostEnvironmentId = makeIpcMethod({
  channel: IpcChannels.GET_HOST_ENVIRONMENT_ID_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.localEnvironment.getHostEnvironmentId")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const contents = yield* fileSystem
      .readFileString(environment.path.join(environment.stateDir, "environment-id"))
      .pipe(Effect.orElseSucceed(() => ""));
    return contents.trim() || null;
  }),
});

const parseGuideRoots = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ workspaceRoot: Schema.String, guideRoot: Schema.String })),
  ),
);

// A project guide may live in the user's documents, outside its source checkout. Return a
// configured directory for this host only. The normal, permission-checked reader opens 项目.md.
export const getQhProjectGuideRoot = makeIpcMethod({
  channel: IpcChannels.QH_PROJECT_GUIDE_ROOT_CHANNEL,
  payload: Schema.Struct({ environmentId: Schema.String, workspaceRoot: Schema.String }),
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.localEnvironment.projectGuideRoot")(function* (input) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
    if (
      !environment.isPackaged ||
      environment.isDevelopment ||
      environment.platform !== "win32" ||
      frontend.current() !== undefined ||
      !localDirectory(input.workspaceRoot)
    )
      return null;
    if ((yield* getHostEnvironmentId.handler(undefined)) !== input.environmentId) return null;
    const files = yield* FileSystem.FileSystem;
    const file = environment.path.join(environment.stateDir, "qh-project-guides.json");
    return yield* Effect.gen(function* () {
      if ((yield* files.stat(file)).size > 65536n) return null;
      const mappings = yield* parseGuideRoots(yield* files.readFileString(file));
      const found = mappings.find(
        (row) =>
          localDirectory(row.workspaceRoot) &&
          environment.path.relative(row.workspaceRoot, input.workspaceRoot) === "",
      );
      return found && localDirectory(found.guideRoot) ? found.guideRoot : null;
    }).pipe(Effect.orElseSucceed(() => null));
  }),
});

export const openQhGlobalAgents = makeIpcMethod({
  channel: IpcChannels.QH_OPEN_GLOBAL_AGENTS_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.Literals(["opened", "missing", "failed"]),
  handler: Effect.fn("desktop.ipc.localEnvironment.openGlobalAgents")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
    if (
      !environment.isPackaged ||
      environment.isDevelopment ||
      environment.platform !== "win32" ||
      frontend.current() !== undefined
    ) {
      return "failed" as const;
    }
    const env = yield* HostProcess.Environment;
    return yield* Effect.promise(() => openGlobalAgents(environment.homeDirectory, env));
  }),
});

const decodeQhImport = Schema.decodeEffect(Schema.fromJsonString(QhConversationImport));

// File access happens once during startup, outside the synchronous preload handler.
export const prepareQhConversationImport = Effect.fn("desktop.ipc.prepareQhConversationImport")(
  function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
    const files = yield* FileSystem.FileSystem;
    const load = Effect.gen(function* () {
      if (!environment.isPackaged || environment.isDevelopment || environment.platform !== "win32")
        return null;
      const file = environment.path.join(environment.stateDir, "qh-conversation-import.json");
      if (!(yield* files.exists(file)) || (yield* files.stat(file)).size > 1_048_576n) return null;
      const receipt = yield* decodeQhImport(yield* files.readFileString(file));
      const host = yield* getHostEnvironmentId.handler(undefined);
      const endpoints = receipt.routes.flatMap((r) => [r.source, r.destination]);
      if (
        receipt.host !== host ||
        !receipt.routes.some((r) => r.destination === host) ||
        receipt.routes.some((r) => r.threads.length === 0) ||
        new Set(endpoints).size !== endpoints.length
      )
        return null;
      return receipt;
    });
    const receipt = yield* load.pipe(Effect.orElseSucceed(() => null));
    return makeSyncIpcMethod({
      channel: IpcChannels.QH_CONVERSATION_IMPORT_CHANNEL,
      result: Schema.NullOr(QhConversationImport),
      handler: () => Effect.succeed(frontend.current() === undefined ? receipt : null),
    });
  },
);
