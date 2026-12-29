import * as Clock from "effect/Clock";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { QhRuleAction, QhRuleStatus } from "@t3tools/contracts/ipc";
import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { githubReader, makeRuleUpdater, off } from "../../custom/qhModeUpdater.ts";
import { localDirectory } from "../../custom/globalAgents.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { QH_MODE_RULES_CHANNEL, QH_MODE_STATUS_CHANNEL } from "../channels.ts";

export const installQhMode = Effect.fn("desktop.ipc.installQhMode")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
  const env = yield* HostProcess.Environment;
  const codex = env.CODEX_HOME || environment.path.join(environment.homeDirectory, ".codex");
  const allowed = () =>
    environment.platform === "win32" &&
    environment.isPackaged &&
    !environment.isDevelopment &&
    frontend.current() === undefined &&
    localDirectory(codex) &&
    environment.path.relative(
      environment.path.join(environment.homeDirectory, ".qingling-harness", "userdata"),
      environment.stateDir,
    ) === "";
  const clock = yield* Clock.Clock;
  const updater = makeRuleUpdater(
    environment.stateDir,
    codex,
    githubReader(env),
    () => clock.currentTimeMillisUnsafe(),
    (status) => {
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed() && !window.webContents.isDestroyed())
          window.webContents.send(QH_MODE_STATUS_CHANNEL, status);
      }
    },
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: QH_MODE_RULES_CHANNEL,
      payload: QhRuleAction,
      result: QhRuleStatus,
      handler: (action) =>
        allowed() ? Effect.promise(() => updater.run(action)) : Effect.succeed(off),
    }),
  );
  if (allowed()) {
    // The check is never on the desktop startup or rendering path. Only an
    // opted-in local profile can reach GitHub. The clock also covers wake.
    yield* Effect.gen(function* () {
      yield* Effect.sleep("4 seconds");
      while (allowed()) {
        yield* Effect.promise(() => updater.run("timer"));
        yield* Effect.sleep("1 minute");
      }
    }).pipe(Effect.forkScoped);
  }
});
