import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { FavoriteExchange, FavoritePair } from "@t3tools/contracts/qhFavorites";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState } from "react";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useStableCallback } from "../hooks/useStableCallback";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { favoriteExchange, serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { localDefaults } from "./qhFavoriteDefaults";
import { FavoriteComparison, pauseKey, syncInfo } from "./QhFavoriteStatus";
import { favoriteReplica, watchFavorites } from "./qhFavoriteReplica";
import { favoriteSession, type FavoriteReport, type Resolution } from "./qhFavoriteSession";

function Coordinator({ primary, desktop, laptop }: FavoritePair & { primary: EnvironmentId }) {
  const [paused] = useLocalStorage(pauseKey, false, Schema.Boolean);
  const [dismissed, dismiss] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const request = useRef<((choice: Resolution) => void) | null>(null);
  const allowed = useEnvironmentScope(desktop, AuthSettingsWriteScope);
  const run = useAtomCommand(favoriteExchange, { reportFailure: false, reportDefect: false });
  const exchange = useStableCallback(async (input: FavoriteExchange, signal: AbortSignal) => {
    const host = readEnvironment(desktop);
    if (host?.connection.phase !== "connected" || !host.serverConfig) return null;
    if (
      !allowed ||
      host.serverConfig?.environment.environmentId !== desktop ||
      host.serverConfig.qhFavoriteExchange !== true ||
      !appAtomRegistry.get(favoriteExchange.permissionAtom(desktop))
    )
      return { state: "denied" } as const;
    const result = await run({ environmentId: desktop, input }, { signal });
    return result._tag === "Success" ? result.value : null;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One window owns the paired mailbox. Wake, reconnect and preference edits prompt an early check.
  useEffect(() => {
    const pair = { desktop, laptop };
    const device = primary === desktop ? "desktop" : "laptop";
    const controller = new AbortController();
    const { signal } = controller;
    const publish = (report: FavoriteReport) => {
      if (signal.aborted) return;
      const before = appAtomRegistry.get(syncInfo)?.report;
      if (before?.status === report.status && before.comparison?.id === report.comparison?.id)
        return;
      appAtomRegistry.set(syncInfo, { report, review: () => dismiss(null) });
    };
    if (paused) {
      publish({ status: "paused" });
      return () => {
        appAtomRegistry.set(syncInfo, null);
      };
    }
    const work = async () => {
      if (signal.aborted) return;
      setActive(true);
      const replica = favoriteReplica(pair, device, () => {
        const models = localDefaults(primary);
        if (!models.length) throw new Error("Favorite providers not ready");
        return models;
      });
      const sync = favoriteSession(pair, device, replica, exchange);
      let timer: number | undefined;
      let busy = false;
      let wakeAgain = false;
      let pending: Resolution | undefined;
      const schedule = (ms: number) => {
        if (signal.aborted) return;
        if (busy) {
          wakeAgain = true;
          return;
        }
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          void tick();
        }, ms);
      };
      const tick = async () => {
        if (signal.aborted || busy) return;
        busy = true;
        const choice = pending;
        pending = undefined;
        let wait = 8000;
        try {
          const report = await sync(AbortSignal.any([signal, AbortSignal.timeout(10000)]), choice);
          if (report.status === "retry") wait = 400;
          if (report.status === "sent") wait = 3500;
          if (!pending) publish(report);
        } catch {
          publish({ status: "blocked" });
        } finally {
          busy = false;
          schedule(wakeAgain ? 200 : wait);
          wakeAgain = false;
        }
      };
      const wake = () => schedule(250);
      const unwatch = watchFavorites(wake);
      window.addEventListener("online", wake);
      window.addEventListener("focus", wake);
      request.current = (choice) => {
        pending = choice;
        schedule(0);
      };
      publish({ status: "waiting" });
      schedule(500);
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      window.clearTimeout(timer);
      unwatch();
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      request.current = null;
    };
    const owner = navigator.locks
      ? navigator.locks.request("qh.favoriteSync", { signal }, work)
      : work();
    void owner.catch(() => publish({ status: "blocked" }));
    return () => {
      controller.abort();
      appAtomRegistry.set(syncInfo, null);
    };
  }, [primary, desktop, laptop, paused, exchange]);
  const comparison = useAtomValue(syncInfo, (s) => s?.report.comparison);
  if (paused || !active || !comparison || dismissed === comparison.id) return null;
  return (
    <FavoriteComparison
      key={comparison.id}
      comparison={comparison}
      onClose={() => dismiss(comparison.id)}
      onChoose={(device) => request.current?.({ id: comparison.id, device })}
    />
  );
}

function LinkedFavorites({ primary }: { primary: EnvironmentId }) {
  const pair = useAtomValue(
    serverEnvironment.configValueAtom(primary),
    (info) => info?.qhFavoritePair,
  );
  if (
    !pair ||
    pair.desktop === pair.laptop ||
    (primary !== pair.desktop && primary !== pair.laptop)
  )
    return null;
  return <Coordinator primary={primary} desktop={pair.desktop} laptop={pair.laptop} />;
}

export function FavoriteSyncHost() {
  const primary = usePrimaryEnvironmentId();
  if (!primary || window.desktopBridge?.isCustomFrontend?.() !== false) return null;
  return <LinkedFavorites primary={primary} />;
}
