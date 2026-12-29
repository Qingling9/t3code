import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { createContext, useContext, useEffect } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { canMarkLatestRunUnread } from "../components/threadActionMenu.logic";
import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useStableCallback } from "../hooks/useStableCallback";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useUiStateStore } from "../uiStateStore";

const pinsSchema = Schema.Array(Schema.String);
const noPins: readonly string[] = [];
type ReadChoice = (thread: EnvironmentThreadShell, unread: boolean) => void;
export const SidebarReadContext = createContext<{
  readonly pins: ReadonlySet<string>;
  readonly setUnread: ReadChoice;
} | null>(null);

function keyOf(thread: EnvironmentThreadShell) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function unseen(thread: EnvironmentThreadShell, localVisit: string | undefined) {
  return hasUnseenCompletion({
    latestRun: thread.latestRun,
    source: thread.source,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisit),
  });
}

// Native T3 can only rewind a completed run. A reminder on an in-flight or interrupted
// thread stays on this client until the user opens the thread or explicitly clears it.
export function useSidebarReadMarkers(
  openKey: string | null,
  markUnread: (target: ScopedThreadRef) => void,
  visit: (target: ScopedThreadRef, visitedAt: string) => void,
) {
  const [keys, setKeys] = useLocalStorage("qh.sidebar.unread.v1", noPins, pinsSchema);
  const pins = new Set(keys);
  const clear = useStableCallback((key: string) => {
    if (pins.has(key)) setKeys((current) => current.filter((k) => k !== key));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume the persisted local reminder on navigation, not on toggling the current row
  useEffect(() => {
    if (openKey) clear(openKey);
  }, [openKey, clear]);
  const setUnread = useStableCallback((thread: EnvironmentThreadShell, unread: boolean) => {
    if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) return;
    const key = keyOf(thread);
    const target = scopeThreadRef(thread.environmentId, thread.id);
    if (!unread) {
      clear(key);
      if (
        thread.latestRun?.completedAt &&
        unseen(thread, useUiStateStore.getState().threadLastVisitedAtById[key])
      ) {
        visit(target, thread.latestRun.completedAt);
      }
      return;
    }
    if (
      canMarkLatestRunUnread(thread.latestRun, thread.source) &&
      threadRuntimeCanArchive(thread.runtime)
    ) {
      clear(key);
      markUnread(target);
    } else {
      setKeys((current) => [key, ...current.filter((k) => k !== key)].slice(0, 500));
    }
  });
  const isUnread = (thread: EnvironmentThreadShell) => {
    const key = keyOf(thread);
    return pins.has(key) || unseen(thread, useUiStateStore.getState().threadLastVisitedAtById[key]);
  };
  return { pins, setUnread, isUnread };
}

export function QhReadToggle({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const ctx = useContext(SidebarReadContext);
  const gt = useGT();
  const key = keyOf(thread);
  const localVisit = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  if (!ctx) return null;
  const unread = ctx.pins.has(key) || unseen(thread, localVisit);
  const label = unread ? gt`Mark read` : gt`Mark unread`;
  if (!allowed && !unread) return null;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          data-qh-read-toggle=""
          aria-label={label}
          aria-pressed={unread}
          disabled={!allowed}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            ctx.setUnread(thread, !unread);
          }}
        />
      }
    >
      <span aria-hidden="true" />
    </SharedTooltipTrigger>
  );
}
