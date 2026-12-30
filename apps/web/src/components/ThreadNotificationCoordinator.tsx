import { isAutomaticallyCreatedThread } from "@t3tools/client-runtime/state/thread-list";
import { getMessages, msg, mSource } from "gt-react";
import type { MessageResolver } from "../i18n/messages";
import {
  type EnvironmentThreadShell,
  type PendingSubagentRequest,
  presentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { AnyRouter } from "@tanstack/react-router";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { monitorHoldsWakeCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Option from "effect/Option";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import {
  effectiveNotificationMode,
  subscribePendingNotifications,
  supportsPendingNotifications,
  type QhNotificationMode,
} from "../custom/qhPendingNotifications";
import { resolveThreadOpenRoute } from "../lib/sideChatPane";
import { isWindowsPlatform } from "../lib/utils";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { environmentSummaries } from "../state/presentation";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
  setNotificationBadge,
  threadNotificationTag,
  unlockNotificationAudio,
} from "../threadNotifications";
import { resolveBackgroundThreadRequest } from "./backgroundThreadAnnouncement";
import {
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import {
  createThreadNotificationGate,
  isSnoozedForNotification,
  type ThreadNotificationKind,
  type ThreadNotificationObservation,
} from "./ThreadNotificationCoordinator.logic";
import { isThreadPoppedOut, isThreadPopoutFocused, revealThreadPopout } from "../threadPopoutStore";
import { toastManager } from "./ui/toast";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../sidebarProjectGrouping";
import { useUiStateStore } from "../uiStateStore";
import { environmentProjects } from "../state/projects";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";

interface NotificationState extends ThreadNotificationObservation {
  readonly raw: OrchestrationV2ThreadShell;
  readonly subagentRequest: PendingSubagentRequest | null;
  readonly thread: EnvironmentThreadShell;
  readonly status: ThreadListStatus;
}

type ToastId = ReturnType<typeof toastManager.add>;
type ThreadBanner = EventTarget & { close: () => void };

// The Web Notification object can be closed by Windows on timeout. Keep a handle in
// Electron until the host confirms a visit/answer, or the user dismisses this item.
function showBanner(
  title: string,
  body: string,
  tag: string,
  completion: boolean,
  taskbar: boolean,
): ThreadBanner {
  const show = taskbar && window.desktopBridge?.showThreadBanner;
  if (!show)
    return new Notification(title, {
      body,
      tag,
      silent: true,
      requireInteraction: completion && isWindowsPlatform(navigator.platform),
    });
  const events = new EventTarget();
  const close = show(
    { id: tag, title: title.slice(0, 256), body: body.slice(0, 1024) },
    (action) => {
      events.dispatchEvent(new Event(action));
    },
  );
  return Object.assign(events, { close });
}

// Visits are watermarks on the thread's host, shared by all its connected clients.
// A late read of a previous result must not acknowledge a more recent one. A visit
// alone never answers a question or accepts an approval request.
function resultWasAcknowledged(state: NotificationState) {
  if (needsResponse(state.status)) return false;
  const { lastVisitedAt, settledAt, settledOverride } = state.thread;
  const at =
    state.completedAt ??
    (state.status === "failed" || state.status === "limited"
      ? Date.parse(state.thread.latestRun?.completedAt ?? state.thread.updatedAt)
      : null);
  if (at === null) return false;
  // Settling a result in the sidebar does not necessarily open the conversation.
  return (
    (lastVisitedAt != null && Date.parse(lastVisitedAt) >= at) ||
    (settledOverride === "settled" && settledAt != null && Date.parse(settledAt) >= at)
  );
}

function wasHandled(
  previous: NotificationState | undefined,
  current: NotificationState | undefined,
) {
  if (!previous || !current || current.thread.archivedAt !== null || current.raw.deletedAt)
    return true;
  if (current.attention !== previous.attention) return true;
  if (needsResponse(current.status)) return false;
  return (
    current.raw.latestRunId !== previous.raw.latestRunId ||
    current.completedAt !== previous.completedAt ||
    resultWasAcknowledged(current)
  );
}

const RESTING_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "idle",
  "completed",
  "failed",
  "interrupted",
  "cancelled",
  "rolled_back",
]);

/** No run is working or queued, and no background work holds the last run's completion. */
const isAtRest = (thread: OrchestrationV2ThreadShell) =>
  RESTING_STATUSES.has(thread.status) && (thread.pendingBackgroundTasks ?? []).length === 0;

interface WatchedEnvironment {
  unsubscribe: () => void;
  previous: Map<ThreadId, NotificationState>;
  requests: Map<ThreadId, NotificationState>;
  initialized: boolean;
  reconnecting: boolean;
  readonly gate: ReturnType<typeof createThreadNotificationGate<ThreadId>>;
}

function needsResponse(status: ThreadListStatus) {
  return status === "approval" || status === "input" || status === "action" || status === "request";
}

/**
 * Turns thread status transitions in every connected environment into sounds, in-app toasts,
 * and desktop notifications. Windows badges follow pending requests, other badges unread alerts.
 */
export function startThreadNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const taskbar = supportsPendingNotifications();
  let appliedMode: QhNotificationMode | null = null;
  let lastCount = -1;
  const pending = new Map<
    string,
    {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      notification: ThreadBanner;
      visitedAtMs: number;
      request: string | null;
    }
  >();
  // The desktop main process waits between checks, even when Chromium throttles this
  // window. One check covers all environments and only the latest alert per thread.
  const deferred = new Map<string, { state: NotificationState; kind: ThreadNotificationKind }>();
  let checking = false;
  const badged = new Set<string>();
  const macDesktop = window.desktopBridge?.getClientPlatform() === "darwin";
  const watched = new Map<EnvironmentId, WatchedEnvironment>();
  let notificationSequence = 0;
  let scopedProjectKeys: ReadonlySet<string> | null = null;
  const inProjectScope = (environmentId: EnvironmentId, thread: EnvironmentThreadShell) =>
    scopedProjectKeys === null || scopedProjectKeys.has(`${environmentId}:${thread.projectId}`);

  const activeThread = () =>
    (router.state.matches.at(-1)?.params ?? {}) as {
      environmentId?: EnvironmentId;
      threadId?: ThreadId;
    };
  /** The thread in the open tab of the route thread's panel. */
  const activePanelThreadId = (byThreadKey = useRightPanelStore.getState().byThreadKey) => {
    const { environmentId, threadId } = activeThread();
    if (environmentId === undefined || threadId === undefined) return null;
    const activeRef = { environmentId, threadId };
    if (isThreadPoppedOut(activeRef)) return null;
    const surface = selectActiveRightPanelSurface(byThreadKey, activeRef);
    return surface?.kind === "thread" ? surface.threadId : null;
  };
  /** Whether the main window shows the thread: on its own route, or a side chat as the open panel tab. */
  const isOnScreen = (environmentId: EnvironmentId, thread: EnvironmentThreadShell) => {
    const active = activeThread();
    if (active.environmentId !== environmentId || active.threadId === undefined) return false;
    if (active.threadId === thread.id) return true;
    return thread.lineage.sideChat === true && activePanelThreadId() === thread.id;
  };
  const isForegroundThread = (environmentId: EnvironmentId, thread: EnvironmentThreadShell) => {
    const ref = { environmentId, threadId: thread.id };
    return (
      isThreadPopoutFocused(ref) ||
      (document.visibilityState === "visible" &&
        document.hasFocus() &&
        isOnScreen(environmentId, thread) &&
        !isThreadPoppedOut(ref))
    );
  };
  const visitedAtMs = (thread: EnvironmentThreadShell) =>
    thread.lastVisitedAt ? Date.parse(thread.lastVisitedAt) : Number.NEGATIVE_INFINITY;
  const forgetNotification = (tag: string, notification: ThreadBanner) => {
    if (pending.get(tag)?.notification !== notification) return;
    pending.delete(tag);
    if (badged.delete(tag)) setNotificationBadge(badged.size);
  };
  const trackNotification = (
    environmentId: EnvironmentId,
    thread: EnvironmentThreadShell,
    notification: ThreadBanner,
    request: string | null,
  ) => {
    const tag = threadNotificationTag(environmentId, thread.id);
    pending.get(tag)?.notification.close();
    pending.set(tag, {
      environmentId,
      threadId: thread.id,
      notification,
      visitedAtMs: visitedAtMs(thread),
      request,
    });
    if (!taskbar) {
      badged.add(tag);
      setNotificationBadge(badged.size);
    }
    if (macDesktop || taskbar) {
      notification.addEventListener("close", () => forgetNotification(tag, notification));
    }
  };
  const closeVisitedPending = (environmentId: EnvironmentId, thread: EnvironmentThreadShell) => {
    const tag = threadNotificationTag(environmentId, thread.id);
    const entry = pending.get(tag);
    if (entry === undefined || !(visitedAtMs(thread) > entry.visitedAtMs)) return;
    // Windows reconciles all surfaces against the exact event below.
    if (macDesktop) {
      if (
        (document.hasFocus() && isOnScreen(environmentId, thread)) ||
        isThreadPopoutFocused(entry)
      )
        return;
    }
    entry.notification.close();
    forgetNotification(tag, entry.notification);
  };
  // Toast ids by thread key, so hiding or opening a thread, or removing its environment, closes them.
  const openToasts = new Map<string, Array<ToastId>>();
  const forgetToast = (key: string, toastId: ToastId) => {
    const remaining = (openToasts.get(key) ?? []).filter((id) => id !== toastId);
    if (remaining.length === 0) openToasts.delete(key);
    else openToasts.set(key, remaining);
  };
  const closeToasts = (shouldClose: (key: string) => boolean) => {
    for (const [key, toastIds] of openToasts) {
      if (!shouldClose(key)) continue;
      for (const toastId of toastIds) toastManager.close(toastId);
      openToasts.delete(key);
    }
  };
  const closeMatchingNotifications = (shouldClose: (key: string) => boolean) => {
    closeToasts(shouldClose);
    for (const key of deferred.keys()) if (shouldClose(key)) deferred.delete(key);
    const count = badged.size;
    for (const [tag, entry] of pending) {
      if (!shouldClose(threadKey(entry))) continue;
      entry.notification.close();
      pending.delete(tag);
      badged.delete(tag);
    }
    if (count !== badged.size) setNotificationBadge(badged.size);
  };
  const closeThreadNotifications = (environmentId: EnvironmentId, threadId: ThreadId) => {
    const opened = threadKey({ environmentId, threadId });
    closeToasts((key) => key === opened);
    if (macDesktop) {
      const tag = threadNotificationTag(environmentId, threadId);
      const entry = pending.get(tag);
      if (entry && !badged.has(tag)) {
        entry.notification.close();
        forgetNotification(tag, entry.notification);
      }
    }
  };
  const closePanelThreadNotifications = () => {
    const { environmentId } = activeThread();
    const threadId = activePanelThreadId();
    if (environmentId === undefined || threadId === null) return;
    closeThreadNotifications(environmentId, threadId);
  };
  const closeOpenedThreadNotifications = () => {
    const { environmentId, threadId } = activeThread();
    if (environmentId === undefined || threadId === undefined) return;
    closeThreadNotifications(environmentId, threadId);
    closePanelThreadNotifications();
  };
  // Count live requests, not the banners Windows happened to display. A task delegated under
  // its parent is represented by that parent's row, just as in the sidebar.
  const syncRequests = () => {
    if (!taskbar) return;
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    let count = 0;
    if (appliedMode && hasDesktopNotifications(appliedMode)) {
      for (const [environmentId, entry] of watched) {
        if (entry.reconnecting) continue;
        for (const [threadId, { thread }] of entry.requests) {
          if (
            inProjectScope(environmentId, thread) &&
            !hidden.has(threadKey({ environmentId, threadId }))
          ) {
            count++;
          }
        }
      }
    }
    if (count !== lastCount) {
      lastCount = count;
      setNotificationBadge(count);
    }
    for (const [tag, banner] of pending) {
      if (!banner.request) continue;
      const entry = watched.get(banner.environmentId);
      if (
        !entry?.reconnecting &&
        entry?.requests.get(banner.threadId)?.attention === banner.request
      )
        continue;
      banner.notification.close();
      pending.delete(tag);
    }
  };
  // A notification shown before the tag filter turned on must not stay on screen. While hiding,
  // one whose thread left the live list (archived) cannot be judged, so it closes too.
  const closeHiddenPending = () => {
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    const live = registry.get(environmentThreadShells.anyEnvironmentHidingAtom)
      ? new Set(registry.get(environmentThreadShells.threadRefsAtom).map(threadKey))
      : null;
    const shouldClose = (key: string) => {
      const ref = parseThreadKey(key);
      const state = watched.get(ref.environmentId)?.previous.get(ref.threadId);
      return (
        hidden.has(key) ||
        (live !== null && !live.has(key)) ||
        (scopedProjectKeys !== null && (!state || !inProjectScope(ref.environmentId, state.thread)))
      );
    };
    closeMatchingNotifications(shouldClose);
    syncRequests();
  };
  const clearBadge = () => {
    badged.clear();
    if (!taskbar) setNotificationBadge(0);
  };
  const clearPending = () => {
    deferred.clear();
    for (const { notification } of pending.values()) notification.close();
    pending.clear();
    clearBadge();
  };
  // macOS can focus T3 before Notification Center finishes delivery. Withdrawing then
  // leaves an empty banner with no click target. Let the user open or dismiss it.
  const clearOnFocus = macDesktop ? clearBadge : clearPending;

  const present = (
    environmentId: EnvironmentId,
    state: NotificationState,
    kind: ThreadNotificationKind,
    m: MessageResolver,
    allowBanner: boolean,
  ) => {
    const { thread, status } = state;
    if (
      !inProjectScope(environmentId, thread) ||
      registry
        .get(environmentThreadShells.hiddenThreadKeysAtom)
        .has(threadKey({ environmentId, threadId: thread.id }))
    )
      return;
    const { inAppNotificationsEnabled, notificationsOnlyWhenNeeded } = getClientSettings();
    // Check again after the asynchronous Windows/fullscreen probe, before any sound.
    if (taskbar && (isForegroundThread(environmentId, thread) || resultWasAcknowledged(state)))
      return;
    // Windows "Notifications only" includes direct results. Pending mode stays requests-only.
    const mode =
      kind === "completion" &&
      !(taskbar && appliedMode === "notifications") &&
      !resolveThreadAlertKinds(notificationsOnlyWhenNeeded).notifyOnCompletion
        ? "off"
        : (appliedMode ?? "off");
    const title =
      kind === "completion"
        ? m(msg("Thread completed"))
        : status === "approval"
          ? m(msg("Approval needed"))
          : status === "limited"
            ? m(msg("Usage limit reached"))
            : status === "failed"
              ? m(msg("Thread failed"))
              : status === "request"
                ? m(msg("Guest request"))
                : status === "action"
                  ? m(msg("Needs you"))
                  : m(msg("Input needed"));
    if (allowBanner && hasNotificationSound(mode)) {
      void playNotificationSound(kind, () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    const threadRef = { environmentId, threadId: thread.id };
    const popoutFocused = isThreadPopoutFocused(threadRef);
    if (popoutFocused && !taskbar) return;
    const openThread = () =>
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: resolveThreadOpenRoute(threadRef, thread, false),
      });
    const focused = document.visibilityState === "visible" && document.hasFocus();
    const viewing = isOnScreen(environmentId, thread) && !isThreadPoppedOut(threadRef);
    const desktopBanner =
      allowBanner &&
      hasDesktopNotifications(mode) &&
      (mode !== "pending" || needsResponse(status)) &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted";
    const showInApp = () => {
      if (!inAppNotificationsEnabled || !focused || viewing || popoutFocused) return;
      const toastKey = threadKey({ environmentId, threadId: thread.id });
      const toastId: ToastId = toastManager.add({
        onRemove: (): void => forgetToast(toastKey, toastId),
        type: kind === "completion" ? "success" : status === "failed" ? "error" : "warning",
        title,
        description: thread.title,
        data: {
          hideCopyButton: true,
          leadingIcon:
            kind === "completion" ? (
              <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
            ) : status === "approval" ? (
              <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : status === "limited" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : status === "failed" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-destructive-foreground" />
            ) : (
              <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
            ),
        },
        actionProps: {
          children: m(msg("Open thread")),
          onClick: () => {
            toastManager.close(toastId);
            if (revealThreadPopout(threadRef)) return;
            openThread();
          },
        },
      });
      openToasts.set(toastKey, [...(openToasts.get(toastKey) ?? []), toastId]);
    };
    // Prefer one Windows banner over a second in-app toast.
    if (!desktopBanner || (!taskbar && focused)) {
      showInApp();
      return;
    }
    const windows = isWindowsPlatform(navigator.platform);
    const tag = threadNotificationTag(environmentId, thread.id);
    try {
      // Closing a previous banner must not withdraw its replacement with the same native ID.
      const notification = showBanner(
        title,
        thread.title,
        taskbar
          ? threadNotificationTag(environmentId, thread.id, ++notificationSequence)
          : windows || macDesktop
            ? `${tag}-${++notificationSequence}`
            : tag,
        kind === "completion",
        taskbar,
      );
      trackNotification(
        environmentId,
        thread,
        notification,
        needsResponse(status) ? state.attention : null,
      );
      if (taskbar) {
        notification.addEventListener(
          "error",
          () => {
            if (pending.get(tag)?.notification !== notification) return;
            forgetNotification(tag, notification);
            showInApp();
          },
          { once: true },
        );
      }
      notification.addEventListener("click", () => {
        if (taskbar && pending.get(tag)?.notification !== notification) return;
        notification.close();
        forgetNotification(tag, notification);
        if (revealThreadPopout(threadRef)) return;
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        openThread();
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
      if (taskbar) showInApp();
    }
  };

  const probeBanner = async (retry: boolean) => {
    const bridge = window.desktopBridge;
    if (retry) {
      if (bridge?.recheckNotificationBanner) return bridge.recheckNotificationBanner();
      // An older desktop may still be serving a newer web client.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 2_000));
    }
    return bridge?.canShowNotificationBanner?.();
  };
  const checkBanners = async () => {
    if (checking || !deferred.size) return;
    checking = true;
    try {
      let retry = false;
      while (deferred.size) {
        const [m, allowed] = await Promise.all([
          getMessages(),
          probeBanner(retry).catch(() => undefined),
        ]);
        retry = false;
        for (const [key, { state, kind }] of deferred) {
          const { environmentId, id } = state.thread;
          const entry = watched.get(environmentId);
          // A stale snapshot cannot confirm or cancel an alert. Reconnect resumes checks.
          if (entry?.reconnecting) continue;
          const current = entry?.previous.get(id);
          if (
            !current ||
            current.thread.archivedAt !== null ||
            current.raw.deletedAt ||
            current.attention !== state.attention ||
            current.completedAt !== state.completedAt ||
            (kind === "completion" &&
              (current.raw.latestRunId !== state.raw.latestRunId ||
                current.raw.latestRunStopRequested ||
                current.raw.latestRunQuiet ||
                isSnoozedForNotification(current.thread, current.completedAt, Date.now())))
          ) {
            deferred.delete(key);
            continue;
          }
          if (allowed === false) {
            retry = true;
            continue;
          }
          deferred.delete(key);
          present(environmentId, current, kind, m, allowed === true);
        }
        if (!retry) break;
      }
    } finally {
      checking = false;
    }
  };

  const observeThreads = (
    environmentId: EnvironmentId,
    entry: WatchedEnvironment,
    threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) => {
    const previous = entry.previous;
    const next = new Map<ThreadId, NotificationState>();
    const requests = new Map<ThreadId, NotificationState>();
    // A parent here also hears of what its tasks on linked environments ask.
    const subagentRequests = registry.get(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
    );
    const delegatedUnderParent = registry.get(environmentThreadShells.delegatedUnderParentAtom);
    const changed: Array<[NotificationState | undefined, NotificationState]> = [];
    for (const rawThread of threads) {
      const sideChat = rawThread.lineage.sideChat === true;
      if (
        !sideChat &&
        isShownUnderParent(
          { environmentId, threadId: rawThread.id },
          rawThread.lineage,
          delegatedUnderParent,
        )
      ) {
        continue;
      }
      const prior = previous.get(rawThread.id);
      // A side chat first seen at rest has nothing to announce, so it is tracked from its next run.
      if (sideChat && prior === undefined && isAtRest(rawThread)) continue;
      const subagentRequest = subagentRequests.get(rawThread.id) ?? null;
      if (
        !entry.reconnecting &&
        prior?.raw === rawThread &&
        prior.subagentRequest === subagentRequest
      ) {
        next.set(rawThread.id, prior);
        if (entry.requests.has(rawThread.id)) requests.set(rawThread.id, prior);
        continue;
      }
      const thread = presentThreadShell(environmentId, rawThread, subagentRequest);
      // A delegated request is already reflected on its parent, even across environments.
      // Skip child alerts and badge entries, without hiding the task or marking it read.
      if (taskbar && isAutomaticallyCreatedThread(thread)) continue;
      let status = resolveThreadListStatus(thread);
      if (status === "ready" && thread.latestRun?.status === "failed") status = "failed";
      // The parent already represents any pending request from a side chat.
      const needsAttention =
        status === "failed" || status === "limited" || (!sideChat && needsResponse(status));
      const requestId = needsAttention ? resolveBackgroundThreadRequest(thread).requestId : null;
      // Queued messages become the latest run while a request stays pending, so a request
      // with an id is keyed by that id alone and announces once.
      const attention = !needsAttention
        ? null
        : requestId !== null
          ? `${status}:${requestId}`
          : `${thread.latestRun?.runId ?? ""}:${status}`;
      const completed = status === "ready" && thread.latestRun?.status === "completed";
      const settled = completed && !monitorHoldsWakeCompletion(rawThread);
      const parsedCompletedAt = Date.parse(thread.latestRun?.completedAt ?? "");
      const completedAt = Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : null;
      const state = {
        raw: rawThread,
        subagentRequest,
        thread,
        status,
        attention,
        requestId,
        settled,
        completedAt: settled ? completedAt : null,
        backgroundWake: rawThread.latestRunBackgroundWake === true,
      };
      next.set(thread.id, state);
      if (
        taskbar &&
        !sideChat &&
        thread.archivedAt === null &&
        !rawThread.deletedAt &&
        needsResponse(status)
      ) {
        requests.set(thread.id, state);
      }
      changed.push([prior, state]);
      if (!taskbar) closeVisitedPending(environmentId, thread);
    }
    const resumed = entry.reconnecting;
    entry.reconnecting = false;
    entry.previous = next;
    if (taskbar) {
      // Only compare the few outstanding alerts. This also drops a deferred fullscreen
      // banner, an in-app fallback or a notification waiting in Action Center.
      closeMatchingNotifications((key) => {
        const ref = parseThreadKey(key);
        if (ref.environmentId !== environmentId) return false;
        const before = previous.get(ref.threadId);
        const after = next.get(ref.threadId);
        return before !== after && wasHandled(before, after);
      });
      entry.requests = requests;
      syncRequests();
    }
    entry.gate.retain(new Set(next.keys()));
    const now = Date.now();
    for (const [prior, state] of changed) {
      const newRequest = taskbar && entry.initialized && !prior && needsResponse(state.status);
      entry.gate.observe(
        state.thread.id,
        newRequest ? { ...state, attention: null, requestId: null } : prior,
        state,
        {
          archived: state.thread.archivedAt !== null,
          quiet:
            state.raw.latestRunStopRequested === true ||
            state.raw.latestRunQuiet === true ||
            !inProjectScope(environmentId, state.thread),
          snoozed: isSnoozedForNotification(state.thread, state.completedAt, now),
        },
      );
    }
    entry.initialized = true;
    if (resumed && deferred.size) void checkBanners();
  };

  const watchEnvironment = (environmentId: EnvironmentId): WatchedEnvironment => {
    const entry: WatchedEnvironment = {
      previous: new Map(),
      requests: new Map(),
      initialized: false,
      reconnecting: false,
      unsubscribe: () => {},
      gate: createThreadNotificationGate<ThreadId>((threadId, kind) => {
        const state = entry.previous.get(threadId);
        if (!state) return;
        const mode = appliedMode;
        // Pending mode should not queue completion banners or duplicate them as in-app toasts.
        if (mode === "pending" && !needsResponse(state.status)) return;
        if (
          taskbar &&
          (isForegroundThread(environmentId, state.thread) || resultWasAcknowledged(state))
        )
          return;
        if (taskbar && mode !== "off") {
          const key = threadKey({ environmentId, threadId });
          if (
            !inProjectScope(environmentId, state.thread) ||
            registry.get(environmentThreadShells.hiddenThreadKeysAtom).has(key)
          )
            return;
          deferred.set(key, { state, kind });
          void checkBanners();
          return;
        }
        void getMessages().then((m) => {
          if (watched.get(environmentId) !== entry) return;
          const current = entry.previous.get(threadId);
          if (current && visitedAtMs(current.thread) <= visitedAtMs(state.thread)) {
            present(environmentId, state, kind, m, true);
          }
        });
      }),
    };
    let threads: ReadonlyArray<OrchestrationV2ThreadShell> | null = null;
    const unsubscribeShell = registry.subscribe(
      environmentShell.stateValueAtom(environmentId),
      (shell) => {
        const nextThreads =
          shell.status === "live" && Option.isSome(shell.snapshot)
            ? shell.snapshot.value.threads
            : null;
        if (nextThreads !== null) {
          // Cursor and project events keep the thread snapshot. Requests and delegated
          // visibility are subscribed separately, so changes there still get observed.
          if (threads === nextThreads) return;
          threads = nextThreads;
          observeThreads(environmentId, entry, threads);
          return;
        }
        // Clear the comparison on disconnect so a reconnect observes even the same rows.
        threads = null;
        entry.reconnecting = true;
        entry.gate.pause();
        syncRequests();
      },
      { immediate: true },
    );
    const reobserve = () => {
      if (threads !== null) observeThreads(environmentId, entry, threads);
    };
    const unsubscribeRequests = registry.subscribe(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
      reobserve,
    );
    const unsubscribeDelegated = registry.subscribe(
      environmentThreadShells.delegatedUnderParentAtom,
      reobserve,
    );
    entry.unsubscribe = () => {
      unsubscribeShell();
      unsubscribeRequests();
      unsubscribeDelegated();
      entry.gate.clear();
    };
    return entry;
  };

  const syncEnvironments = () => {
    const enabled = appliedMode !== "off" || getClientSettings().inAppNotificationsEnabled;
    if (!enabled) closeToasts(() => true);
    const environmentIds = enabled ? registry.get(environmentSummaries.environmentIdsAtom) : [];
    const activeIds = new Set(environmentIds);
    for (const [environmentId, entry] of watched) {
      if (activeIds.has(environmentId)) continue;
      entry.unsubscribe();
      watched.delete(environmentId);
    }
    for (const environmentId of environmentIds) {
      if (!watched.has(environmentId)) watched.set(environmentId, watchEnvironment(environmentId));
    }
    syncRequests();
  };

  const pruneRemovedEnvironments = () => {
    const activeIds = new Set(registry.get(environmentSummaries.environmentIdsAtom));
    closeMatchingNotifications((key) => !activeIds.has(parseThreadKey(key).environmentId));
  };

  // Listeners that only exist for some notification modes, rebuilt when the mode changes.
  let stopModeListeners = () => {};
  const applyMode = () => {
    const nextMode = effectiveNotificationMode(getClientSettings().notificationMode);
    if (nextMode === appliedMode) return;
    appliedMode = nextMode;
    stopModeListeners();
    clearPending();
    const stops: Array<() => void> = [];
    if (hasDesktopNotifications(nextMode)) {
      const unsubscribeBadgeClear = window.desktopBridge?.onNotificationBadgeClear(clearOnFocus);
      if (!taskbar) window.addEventListener("focus", clearOnFocus);
      stops.push(() => {
        unsubscribeBadgeClear?.();
        window.removeEventListener("focus", clearOnFocus);
        clearPending();
      });
    }
    if (hasNotificationSound(nextMode)) {
      // Electron's default autoplay policy needs no gesture, unlike browsers.
      if (window.desktopBridge) unlockNotificationAudio();
      document.addEventListener("pointerdown", unlockNotificationAudio);
      document.addEventListener("keydown", unlockNotificationAudio);
      stops.push(() => {
        document.removeEventListener("pointerdown", unlockNotificationAudio);
        document.removeEventListener("keydown", unlockNotificationAudio);
      });
    }
    stopModeListeners = () => {
      for (const stop of stops) stop();
    };
  };

  const syncProjectScope = () => {
    const settings = selectProjectGroupingSettings(getClientSettings());
    const groups = buildSidebarProjectSnapshots(
      {
        projects: registry.get(environmentProjects.projectsAtom),
        settings,
        groupScratchProjects: true,
        primaryEnvironmentId: registry.get(primaryEnvironmentIdAtom),
        resolveEnvironmentLabel: () => null,
      },
      mSource,
    );
    const scope = resolveSidebarProjectScope({
      groups,
      keys: useUiStateStore.getState().sidebarProjectScopeKeys,
      settings,
    });
    scopedProjectKeys = scope.scopedProjectKeys;
    closeHiddenPending();
  };
  const unsubscribeProjectScope = useUiStateStore.subscribe((state, previous) => {
    if (state.sidebarProjectScopeKeys !== previous.sidebarProjectScopeKeys) syncProjectScope();
  });
  const unsubscribeProjects = [
    registry.subscribe(environmentProjects.projectsAtom, syncProjectScope),
    registry.subscribe(primaryEnvironmentIdAtom, syncProjectScope),
  ];
  const onSettings = () => {
    syncProjectScope();
    applyMode();
    syncEnvironments();
  };
  const unsubscribeSettings = subscribeClientSettings(onSettings);
  const unsubscribePending = taskbar ? subscribePendingNotifications(onSettings) : undefined;
  const unsubscribeEnvironmentIds = registry.subscribe(
    environmentSummaries.environmentIdsAtom,
    () => {
      pruneRemovedEnvironments();
      syncEnvironments();
    },
  );
  const unsubscribeHidden = [
    registry.subscribe(environmentThreadShells.hiddenThreadKeysAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.anyEnvironmentHidingAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.threadRefsAtom, closeHiddenPending),
  ];
  const unsubscribeRoute = router.subscribe("onResolved", closeOpenedThreadNotifications);
  const unsubscribePanel = useRightPanelStore.subscribe((state, previous) => {
    if (state.byThreadKey === previous.byThreadKey) return;
    if (activePanelThreadId() !== activePanelThreadId(previous.byThreadKey)) {
      closePanelThreadNotifications();
    }
  });
  onSettings();

  return () => {
    unsubscribeSettings();
    unsubscribePending?.();
    unsubscribeProjectScope();
    for (const unsubscribe of unsubscribeProjects) unsubscribe();
    unsubscribeEnvironmentIds();
    for (const unsubscribe of unsubscribeHidden) unsubscribe();
    unsubscribeRoute();
    unsubscribePanel();
    for (const entry of watched.values()) entry.unsubscribe();
    watched.clear();
    deferred.clear();
    syncRequests();
    stopModeListeners();
    closeToasts(() => true);
  };
}
