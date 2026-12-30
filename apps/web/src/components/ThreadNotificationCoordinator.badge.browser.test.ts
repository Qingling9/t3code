import type { DesktopBridge } from "@t3tools/contracts/ipc";
import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { setLocale } from "gt-react";
import { expect, it, vi } from "vite-plus/test";

import { fakeTimers, stubGlobal } from "../../test/render";
import { RELEASED_COMPLETION_GRACE_MS } from "./ThreadNotificationCoordinator.logic";

const state = vi.hoisted(() => ({
  mode: "notifications",
  inApp: false,
  onlyWhenNeeded: false,
  toast: vi.fn(),
  closeToast: vi.fn(),
  shells: null as unknown as { set: (id: string, value: unknown) => void },
  navigate: vi.fn(),
  sound: vi.fn(),
  unlock: vi.fn(),
  badge: vi.fn(),
  settingsListeners: new Set<() => void>(),
}));
vi.mock(import("./ui/toast"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    toastManager: {
      ...actual.toastManager,
      add: state.toast as never,
      close: state.closeToast as never,
    },
  };
});
vi.mock(import("../state/shell"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentShell: {
      ...actual.environmentShell,
      stateValueAtom: ((id: string) => shellAtom(id)) as never,
    },
  };
});
vi.mock(import("../state/presentation"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentSummaries: {
      ...actual.environmentSummaries,
      // Read lazily: the factory runs before this module's own bindings exist.
      get environmentIdsAtom() {
        return environmentIdsAtom as never;
      },
    },
  };
});
vi.mock(import("../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      pendingSubagentRequestsAtom: (() => noRequestsAtom) as never,
      get delegatedUnderParentAtom() {
        return noDelegatedAtom as never;
      },
    },
  };
});
vi.mock(import("../state/projects"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentProjects: {
      ...actual.environmentProjects,
      get projectsAtom() {
        return projectsAtom as never;
      },
    },
  };
});
vi.mock(import("../hooks/useSettings"), async (original) => ({
  ...(await original()),
  subscribeClientSettings: ((listener: () => void) => {
    state.settingsListeners.add(listener);
    return () => state.settingsListeners.delete(listener);
  }) as never,
  getClientSettings: (() => ({
    notificationMode: state.mode,
    inAppNotificationsEnabled: state.inApp,
    notificationsOnlyWhenNeeded: state.onlyWhenNeeded,
    sidebarProjectGroupingMode: "repository",
    sidebarProjectGroupingOverrides: {},
  })) as never,
}));
vi.mock(import("../threadNotifications"), async (original) => ({
  ...(await original()),
  playNotificationSound: state.sound,
  unlockNotificationAudio: state.unlock,
  setNotificationBadge: state.badge,
}));

import { useRightPanelStore } from "../rightPanelStore";
import { useUiStateStore } from "../uiStateStore";
import { startThreadNotifications } from "./ThreadNotificationCoordinator";

let registry: AtomRegistry.AtomRegistry;
const shellAtom = Atom.family((_id: string) => Atom.make<unknown>(null));
const environmentIdsAtom = Atom.make<ReadonlyArray<string>>([]);
const noRequestsAtom = Atom.make<ReadonlyMap<string, "approval" | "user_input">>(new Map());
const noDelegatedAtom = Atom.make<ReadonlySet<string>>(new Set<string>());
const projectsAtom = Atom.make(
  ["project", "other"].map((id) => ({
    id,
    environmentId: "one",
    title: id,
    workspaceRoot: `/repo/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-09-13T07:00:00.000Z",
    updatedAt: "2026-09-13T07:00:00.000Z",
    scripts: [],
  })),
);
state.shells = { set: (id, value) => registry.set(shellAtom(id), value) };

class TestNotification extends EventTarget {
  static permission = "granted";
  static sent: TestNotification[] = [];
  close = vi.fn();
  get tag() {
    return this.options.tag ?? "";
  }
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    super();
    TestNotification.sent.push(this);
  }
}

const thread = {
  id: "thread",
  title: "Test thread",
  createdBy: "user",
  archivedAt: null as string | null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingRequestId: "request-1",
  session: null as { status: string } | null,
  latestTurn: { turnId: "turn", state: "running", completedAt: null as string | null },
};
let focused = false;
let visibility = "visible";

const SHELL_NOW = DateTime.makeUnsafe("2026-09-13T07:00:00.000Z");

function toV2ThreadShell(input: typeof thread) {
  const latestTurn = input.latestTurn;
  return {
    id: input.id,
    projectId: "project",
    title: input.title,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: input.id,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: input.createdBy,
    creationSource: "web",
    latestRunId: latestTurn.turnId,
    activeRunId: null,
    status:
      latestTurn.state === "completed"
        ? "completed"
        : latestTurn.state === "error" || input.session?.status === "error"
          ? "failed"
          : "running",
    pendingRuntimeRequest: input.hasPendingUserInput
      ? { id: input.pendingRequestId, kind: "user_input", createdAt: SHELL_NOW }
      : input.hasPendingApprovals
        ? { id: input.pendingRequestId, kind: "command", createdAt: SHELL_NOW }
        : null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: SHELL_NOW,
    updatedAt: SHELL_NOW,
    latestRunRequestedAt: SHELL_NOW,
    latestRunStartedAt: SHELL_NOW,
    latestRunCompletedAt: latestTurn.completedAt
      ? DateTime.makeUnsafe(latestTurn.completedAt)
      : undefined,
    archivedAt: input.archivedAt ? DateTime.makeUnsafe(input.archivedAt) : null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

function shell(overrides: Partial<typeof thread> = {}, ...others: Partial<typeof thread>[]) {
  return {
    status: "live",
    snapshot: Option.some({
      threads: [overrides, ...others].map((override) =>
        toV2ThreadShell({ ...thread, ...override }),
      ),
    }),
  };
}
// The mocked modules read `state` and the focus flags, so every test resets them before
// starting the service.
async function setup(locale = "en") {
  await setLocale(locale);
  vi.clearAllMocks();
  const stack = new AsyncDisposableStack();
  registry = AtomRegistry.make();
  const testRegistry = registry;
  stack.defer(() => testRegistry.dispose());
  state.mode = "notifications";
  state.inApp = false;
  state.onlyWhenNeeded = false;
  state.settingsListeners.clear();
  useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
  stack.defer(() => useUiStateStore.setState({ sidebarProjectScopeKeys: [] }));
  registry.set(environmentIdsAtom, ["one", "two"]);
  registry.set(noRequestsAtom, new Map());
  state.shells.set("one", shell());
  state.shells.set("two", shell());
  focused = false;
  visibility = "visible";
  TestNotification.permission = "granted";
  TestNotification.sent = [];
  stack.use(stubGlobal("Notification", TestNotification));
  stack.use(vi.spyOn(window, "focus").mockImplementation(() => undefined));
  stack.use(vi.spyOn(document, "hasFocus").mockImplementation(() => focused));
  stack.use(
    vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility as DocumentVisibilityState),
  );
  const routeListeners = new Set<() => void>();
  const route = { params: {} as Record<string, string> };
  const router = {
    state: { matches: [route] },
    navigate: state.navigate,
    subscribe: (_event: string, listener: () => void) => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
  } as unknown as AnyRouter;
  return {
    start: () => {
      stack.defer(startThreadNotifications(testRegistry, router));
    },
    setEnvironmentIds: (ids: ReadonlyArray<string>) => testRegistry.set(environmentIdsAtom, ids),
    openThread: (environmentId: string, threadId: string) => {
      route.params = { environmentId, threadId };
      for (const listener of routeListeners) listener();
    },
    changeSettings: () => {
      for (const listener of state.settingsListeners) listener();
    },
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

function qhWindows(
  canShowNotificationBanner: (retry?: boolean) => Promise<boolean> = async () => true,
  showThreadBanner?: DesktopBridge["showThreadBanner"],
) {
  return stubGlobal("desktopBridge", {
    getClientPlatform: () => "win32",
    canShowNotificationBanner,
    recheckNotificationBanner: () => canShowNotificationBanner(true),
    ...(showThreadBanner ? { showThreadBanner } : {}),
    revealWindow: vi.fn(async () => undefined),
    onNotificationBadgeClear: () => () => {},
  });
}

function receivedSnapshot(visit: string | null, changes: Partial<typeof thread> = {}) {
  return {
    status: "live",
    snapshot: Option.some({
      threads: [
        {
          ...toV2ThreadShell({ ...thread, ...changes }),
          lastVisitedAt: visit === null ? null : DateTime.makeUnsafe(visit),
        },
      ],
    }),
  };
}

const result = {
  turnId: "turn",
  state: "completed",
  completedAt: "2026-09-13T07:05:00.000Z",
};

function recordingBanners() {
  const close = vi.fn();
  const show = vi.fn<NonNullable<DesktopBridge["showThreadBanner"]>>(
    ({ id }) =>
      () =>
        close(id),
  );
  return { show, close };
}

it("withdraws only the result read on another client, even with identical thread ids", async () => {
  const { show, close } = recordingBanners();
  using _desktop = qhWindows(undefined, show);
  await using app = await setup();
  app.start();
  for (const env of ["one", "two"])
    state.shells.set(env, receivedSnapshot(null, { latestTurn: result }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  const [first, onFirst] = show.mock.calls[0]!;
  const [second, onSecond] = show.mock.calls[1]!;
  expect(first.id).toMatch(/^[a-f0-9]{16}$/);
  expect(first.id).not.toBe(second.id);
  expect(TestNotification.sent).toHaveLength(0);
  state.shells.set("one", receivedSnapshot("2026-09-13T07:04:59.999Z", { latestTurn: result }));
  expect(close).not.toHaveBeenCalled();
  state.shells.set("one", receivedSnapshot(result.completedAt, { latestTurn: result }));
  expect(close.mock.calls).toEqual([[first.id]]);
  onFirst("click");
  expect(state.navigate).not.toHaveBeenCalled();
  onSecond("click");
  expect(state.navigate).toHaveBeenCalledWith(
    expect.objectContaining({
      params: expect.objectContaining({ environmentId: "two", threadId: "thread" }),
    }),
  );
  expect(close.mock.calls).toEqual([[first.id], [second.id]]);
});

it("withdraws a result marked done in the other sidebar and a failure read on the other device", async () => {
  const { show, close } = recordingBanners();
  using _desktop = qhWindows(undefined, show);
  await using app = await setup();
  app.start();
  const error = { ...result, state: "error" };
  state.shells.set("one", receivedSnapshot(null, { latestTurn: result }));
  state.shells.set("two", receivedSnapshot(null, { latestTurn: error }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  const markDone = (when: string) =>
    state.shells.set("one", {
      status: "live",
      snapshot: Option.some({
        threads: [
          {
            ...toV2ThreadShell({ ...thread, latestTurn: result }),
            settledOverride: "settled",
            settledAt: DateTime.makeUnsafe(when),
          },
        ],
      }),
    });
  markDone("2026-09-13T07:00:00.000Z");
  expect(close).not.toHaveBeenCalled();
  markDone("2026-09-13T07:06:00.000Z");
  expect(close.mock.calls).toEqual([[show.mock.calls[0]![0].id]]);
  state.shells.set("two", receivedSnapshot(result.completedAt, { latestTurn: error }));
  expect(close).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenCalledTimes(2);
});

it("keeps an unanswered request on a remote visit but withdraws it when answered or replaced", async () => {
  const { show, close } = recordingBanners();
  using _desktop = qhWindows(undefined, show);
  await using app = await setup();
  app.start();
  state.shells.set("one", shell({ hasPendingUserInput: true }));
  state.shells.set("two", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  const later = "2026-09-13T07:08:00.000Z";
  state.shells.set("one", receivedSnapshot(later, { hasPendingUserInput: true }));
  state.shells.set("two", receivedSnapshot(later, { hasPendingApprovals: true }));
  expect(close).not.toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(2);
  state.shells.set("one", receivedSnapshot(later));
  expect(close.mock.calls).toEqual([[show.mock.calls[0]![0].id]]);
  expect(state.badge).toHaveBeenLastCalledWith(1);
  state.shells.set(
    "two",
    receivedSnapshot(later, { hasPendingApprovals: true, pendingRequestId: "replacement" }),
  );
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(3));
  expect(close).toHaveBeenLastCalledWith(show.mock.calls[1]![0].id);
  expect(state.badge).toHaveBeenLastCalledWith(1);
  state.shells.set("two", receivedSnapshot(later));
  expect(close).toHaveBeenLastCalledWith(show.mock.calls[2]![0].id);
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("drops a result read elsewhere while fullscreen or disconnected, without touching a newer result", async () => {
  const exit = Promise.withResolvers<boolean>();
  const probe = vi
    .fn(async () => true)
    .mockResolvedValueOnce(false)
    .mockReturnValueOnce(exit.promise);
  const { show, close } = recordingBanners();
  using _desktop = qhWindows(probe, show);
  await using app = await setup();
  app.start();
  state.shells.set("one", receivedSnapshot(null, { latestTurn: result }));
  await vi.waitFor(() => expect(probe).toHaveBeenLastCalledWith(true));
  state.shells.set("one", receivedSnapshot(result.completedAt, { latestTurn: result }));
  exit.resolve(true);
  state.shells.set("two", receivedSnapshot(null, { latestTurn: result }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  state.shells.set("two", { status: "offline", snapshot: Option.none() });
  state.shells.set("two", receivedSnapshot(result.completedAt, { latestTurn: result }));
  expect(close.mock.calls).toEqual([[show.mock.calls[0]![0].id]]);
  state.shells.set("two", shell({ latestTurn: { ...thread.latestTurn, turnId: "new" } }));
  const newer = { ...result, turnId: "new", completedAt: "2026-09-13T07:10:00.000Z" };
  state.shells.set("two", receivedSnapshot(result.completedAt, { latestTurn: newer }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  state.shells.set("two", receivedSnapshot("2026-09-13T07:06:00.000Z", { latestTurn: newer }));
  expect(close).toHaveBeenCalledTimes(1);
  state.shells.set("two", receivedSnapshot(newer.completedAt, { latestTurn: newer }));
  expect(close).toHaveBeenCalledTimes(2);
});

it("withdraws a fallback toast after a remote read and suppresses an already-seen result", async () => {
  const { show } = recordingBanners();
  using _desktop = qhWindows(undefined, show);
  await using app = await setup();
  state.inApp = true;
  state.toast.mockReturnValueOnce("fallback");
  focused = true;
  app.start();
  state.shells.set("one", receivedSnapshot(null, { latestTurn: result }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
  show.mock.calls[0]![1]("error");
  expect(state.toast).toHaveBeenCalledTimes(1);
  state.shells.set("one", receivedSnapshot(result.completedAt, { latestTurn: result }));
  expect(state.closeToast).toHaveBeenCalledWith("fallback");
  state.shells.set("two", receivedSnapshot(result.completedAt, { latestTurn: result }));
  state.shells.set("one", shell({ hasPendingUserInput: true }));
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
  expect(show.mock.calls[1]?.[0].title).toBe("Input needed");
});

it("honors an explicit opt-out on Windows instead of silently re-enabling prompts", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  state.mode = "off";
  localStorage.setItem("qh.notifyPending.v1", "false");
  try {
    app.start();
    state.shells.set("one", shell({ hasPendingApprovals: true }));
    expect(state.badge).toHaveBeenLastCalledWith(0);
    expect(TestNotification.sent).toHaveLength(0);
  } finally {
    localStorage.removeItem("qh.notifyPending.v1");
  }
});

it("only banners the other chat while focused, and retains both real requests on the taskbar", async () => {
  using _desktop = qhWindows();
  await using app = await setup("zh");
  state.mode = "off";
  focused = true;
  state.inApp = true;
  app.openThread("one", "thread");
  app.start();
  state.shells.set("one", shell({ hasPendingUserInput: true }));
  state.shells.set("two", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("需要审批");
  window.dispatchEvent(new Event("focus"));
  expect(TestNotification.sent[0]?.close).not.toHaveBeenCalled();
  expect(TestNotification.sent[0]?.tag).toHaveLength(16);
  expect(state.toast).not.toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(2);
  expect(window.focus).not.toHaveBeenCalled();
  expect(state.navigate).not.toHaveBeenCalled();
});

it("alerts a personal result after leaving QH, even with the old quiet-completion preference", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  state.mode = "notifications";
  state.onlyWhenNeeded = true;
  state.inApp = true;
  app.openThread("one", "thread");
  app.start();
  const latestTurn = {
    turnId: "turn",
    state: "completed",
    completedAt: "2026-09-13T07:00:01.000Z",
  };
  state.shells.set("one", shell({ latestTurn }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  state.shells.set("one", shell({ latestTurn }));
  expect(TestNotification.sent.map((x) => x.title)).toEqual(["Thread completed"]);
  expect(TestNotification.sent[0]?.options.silent).toBe(true);
  expect(state.sound).not.toHaveBeenCalled();
  expect(state.toast).not.toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
  expect(window.focus).not.toHaveBeenCalled();
});

it("when QH is focused, alerts other chats but not the one being read", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  focused = true;
  state.onlyWhenNeeded = true;
  app.openThread("one", "thread");
  app.start();
  const latestTurn = {
    turnId: "turn",
    state: "completed",
    completedAt: "2026-09-13T07:00:01.000Z",
  };
  state.shells.set("one", shell({ latestTurn, title: "Reading" }));
  state.shells.set("two", shell({ latestTurn, title: "Other device" }));
  await vi.waitFor(() =>
    expect(TestNotification.sent.map((n) => n.options.body)).toEqual(["Other device"]),
  );
});

it("does not make a second alert or badge for automatic conversations", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  const child = { id: "child", title: "Automatic", createdBy: "agent" };
  state.shells.set("one", shell({}, child));
  state.shells.set("two", shell({ createdBy: "agent" }));
  app.start();
  const latestTurn = {
    turnId: "turn",
    state: "completed",
    completedAt: "2026-09-13T07:00:01.000Z",
  };
  state.shells.set(
    "one",
    shell({ title: "Parent", hasPendingApprovals: true }, { ...child, latestTurn }),
  );
  state.shells.set("two", shell({ createdBy: "agent", hasPendingUserInput: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.options.body).toBe("Parent");
  expect(state.badge).toHaveBeenLastCalledWith(1);
  state.shells.set("one", shell({}, child));
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("checks focus again on leaving fullscreen before replaying queued alerts", async () => {
  const exit = Promise.withResolvers<boolean>();
  const probe = vi.fn(async () => exit.promise).mockResolvedValueOnce(false);
  using _desktop = qhWindows(probe);
  await using app = await setup();
  app.start();
  state.shells.set("one", shell({ title: "Now viewing", hasPendingUserInput: true }));
  state.shells.set("two", shell({ title: "Other", hasPendingApprovals: true }));
  await vi.waitFor(() => expect(probe).toHaveBeenLastCalledWith(true));
  focused = true;
  app.openThread("one", "thread");
  exit.resolve(true);
  await vi.waitFor(() =>
    expect(TestNotification.sent.map((n) => n.options.body)).toEqual(["Other"]),
  );
  expect(state.badge).toHaveBeenLastCalledWith(2);
});

it.each([null, "true"])(
  "keeps default and explicit pending mode quiet on completion (%s)",
  async (preference) => {
    using _desktop = qhWindows();
    await using app = await setup();
    focused = true;
    state.mode = "off";
    state.inApp = true;
    if (preference !== null) localStorage.setItem("qh.notifyPending.v1", preference);
    try {
      app.start();
      state.shells.set(
        "one",
        shell({
          latestTurn: {
            turnId: "turn",
            state: "completed",
            completedAt: "2026-09-13T07:00:01.000Z",
          },
        }),
      );
      state.shells.set("two", shell({ hasPendingApprovals: true }));
      await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
      expect(TestNotification.sent[0]?.title).toBe("Approval needed");
      expect(state.toast).not.toHaveBeenCalled();
      TestNotification.sent[0]?.dispatchEvent(new Event("error"));
      expect(state.toast).toHaveBeenCalledTimes(1);
      expect(state.badge).toHaveBeenLastCalledWith(1);
      expect(window.focus).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem("qh.notifyPending.v1");
    }
  },
);

it("counts unresolved conversations across environments independently of focus and visits", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  state.mode = "off";
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  state.shells.set("two", shell({ hasPendingUserInput: true }));
  app.start();
  expect(state.badge).toHaveBeenLastCalledWith(2);
  expect(TestNotification.sent).toHaveLength(0);
  focused = true;
  window.dispatchEvent(new Event("focus"));
  app.openThread("one", "thread");
  expect(state.badge).toHaveBeenLastCalledWith(2);
  state.shells.set("one", shell());
  expect(state.badge).toHaveBeenLastCalledWith(1);
  app.setEnvironmentIds(["one"]);
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("silently notifies once per pending request and follows the correct conversation only on click", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  state.mode = "off";
  app.start();
  state.shells.set("two", shell({ hasPendingUserInput: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  const alert = TestNotification.sent[0]!;
  expect(alert.title).toBe("Input needed");
  expect(alert.options.silent).toBe(true);
  expect(state.sound).not.toHaveBeenCalled();
  expect(window.focus).not.toHaveBeenCalled();
  expect(state.navigate).not.toHaveBeenCalled();
  state.shells.set(
    "two",
    shell({ hasPendingUserInput: true, latestTurn: { ...thread.latestTurn, turnId: "queued" } }),
  );
  expect(state.badge).toHaveBeenLastCalledWith(1);
  alert.dispatchEvent(new Event("click"));
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: { environmentId: "two", threadId: "thread" },
  });
  expect(state.badge).toHaveBeenLastCalledWith(1);
  state.shells.set(
    "two",
    shell({
      latestTurn: { turnId: "next", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" },
    }),
  );
  expect(state.badge).toHaveBeenLastCalledWith(0);
  await Promise.resolve();
  expect(TestNotification.sent).toHaveLength(1);
});

it.each(["off", "notifications"] as const)(
  "defers fullscreen alerts and replays only permitted live events (%s)",
  async (mode) => {
    const expected = mode === "off" ? ["Input needed"] : ["Thread completed", "Input needed"];
    const exit = Promise.withResolvers<boolean>();
    const probe = vi.fn(async () => exit.promise).mockResolvedValueOnce(false);
    using _desktop = qhWindows(probe);
    await using app = await setup();
    state.mode = mode;
    // The user is in a full-screen game, with this same chat still open behind it.
    focused = false;
    app.openThread("one", "thread");
    app.start();
    const completed = {
      turnId: "turn",
      state: "completed",
      completedAt: "2026-09-13T07:00:01.000Z",
    };
    state.shells.set("one", shell({ latestTurn: completed }));
    state.shells.set(
      "two",
      shell({ hasPendingApprovals: true }, { id: "other", hasPendingUserInput: true }),
    );
    await vi.waitFor(() => expect(probe).toHaveBeenLastCalledWith(true));
    expect(state.badge).toHaveBeenLastCalledWith(2);
    expect(TestNotification.sent).toHaveLength(0);
    expect(state.sound).not.toHaveBeenCalled();
    state.shells.set("two", shell({}, { id: "other", hasPendingUserInput: true }));
    expect(state.badge).toHaveBeenLastCalledWith(1);
    exit.resolve(true);
    await vi.waitFor(() => expect(TestNotification.sent.map((n) => n.title)).toEqual(expected));
    expect(probe).toHaveBeenCalledTimes(2);
    expect(state.sound).not.toHaveBeenCalled();
    expect(window.focus).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
    state.shells.set("two", shell({}, { id: "other", hasPendingUserInput: true }));
    expect(TestNotification.sent.at(-1)?.close).not.toHaveBeenCalled();
    state.shells.set("two", shell());
    expect(TestNotification.sent.at(-1)?.close).toHaveBeenCalled();
    expect(state.badge).toHaveBeenLastCalledWith(0);
  },
);

it("rechecks fullscreen again and drops stale runs, archived threads and superseded prompts", async () => {
  const exit = Promise.withResolvers<boolean>();
  const probe = vi
    .fn(async () => exit.promise)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false);
  using _desktop = qhWindows(probe);
  await using app = await setup();
  state.mode = "notifications-and-sound";
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "done", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" },
    }),
  );
  state.shells.set(
    "two",
    shell({ hasPendingApprovals: true }, { id: "other", hasPendingUserInput: true }),
  );
  await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(3));
  expect(TestNotification.sent).toHaveLength(0);
  expect(state.sound).not.toHaveBeenCalled();
  state.shells.set("one", shell());
  state.shells.set(
    "two",
    shell(
      { hasPendingUserInput: true, pendingRequestId: "request-2" },
      { id: "other", hasPendingUserInput: true, archivedAt: "2026-09-13T08:00:00Z" },
    ),
  );
  exit.resolve(true);
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Input needed");
  expect(state.sound).toHaveBeenCalledTimes(1);
  expect(state.badge).toHaveBeenLastCalledWith(1);
});

it("waits for a fresh snapshot on reconnect and does not replay the queue after opt-out", async () => {
  const exit = Promise.withResolvers<boolean>();
  const probe = vi
    .fn(async () => true)
    .mockResolvedValueOnce(false)
    .mockReturnValueOnce(exit.promise);
  using _desktop = qhWindows(probe);
  await using app = await setup();
  app.start();
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(probe).toHaveBeenLastCalledWith(true));
  using _timers = fakeTimers();
  state.shells.set("one", { status: "offline", snapshot: Option.none() });
  exit.resolve(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(TestNotification.sent).toHaveLength(0);
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  const delayed = Promise.withResolvers<boolean>();
  probe.mockReturnValueOnce(delayed.promise);
  state.shells.set("two", shell({ hasPendingUserInput: true }));
  state.mode = "off";
  localStorage.setItem("qh.notifyPending.v1", "false");
  try {
    app.changeSettings();
    delayed.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.badge).toHaveBeenLastCalledWith(0);
    expect(TestNotification.sent).toHaveLength(1);
    expect(probe).toHaveBeenCalledTimes(4);
  } finally {
    localStorage.removeItem("qh.notifyPending.v1");
  }
});

it("does not resurrect a pending prompt after a reply while Windows is being queried", async () => {
  const first = Promise.withResolvers<boolean>();
  const probe = vi.fn(async () => true).mockReturnValueOnce(first.promise);
  using _desktop = qhWindows(probe);
  await using app = await setup();
  state.mode = "off";
  app.start();
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  state.shells.set("one", shell());
  expect(state.badge).toHaveBeenLastCalledWith(0);
  first.resolve(true);
  state.shells.set("two", shell({ hasPendingUserInput: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Input needed");
  state.shells.set("two", { status: "offline", snapshot: Option.none() });
  expect(state.badge).toHaveBeenLastCalledWith(0);
  expect(TestNotification.sent[0]?.close).toHaveBeenCalled();
  state.shells.set("two", shell({ hasPendingUserInput: true }));
  expect(state.badge).toHaveBeenLastCalledWith(1);
  expect(probe).toHaveBeenCalledTimes(1);
});

it("keeps the live counter without OS permission and does not badge completions or failures", async () => {
  using _desktop = qhWindows();
  await using app = await setup();
  state.mode = "off";
  TestNotification.permission = "denied";
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "next", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" },
    }),
  );
  state.shells.set("two", shell({ session: { status: "error" } }));
  expect(state.badge).toHaveBeenLastCalledWith(0);
  state.shells.set(
    "one",
    shell({ hasPendingApprovals: true }, { id: "another", hasPendingUserInput: true }),
  );
  expect(state.badge).toHaveBeenLastCalledWith(2);
  await Promise.resolve();
  expect(TestNotification.sent).toHaveLength(0);
});

it("notifies for a request added while a cursor-only snapshot keeps the thread list", async () => {
  await using app = await setup();
  const initial = shell();
  app.setEnvironmentIds(["one"]);
  state.shells.set("one", initial);
  app.start();

  state.shells.set("one", {
    ...initial,
    snapshot: Option.map(initial.snapshot, (value) => ({ ...value, snapshotSequence: 1 })),
  });
  registry.set(noRequestsAtom, new Map([["thread", "approval"]]));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Approval needed");
});

it.each(["hasPendingApprovals"] as const)(
  "badges %s and clears when notifications are disabled",
  async (flag) => {
    await using app = await setup();
    app.start();
    state.shells.set("one", shell({ [flag]: true }));
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
    expect(state.badge).toHaveBeenLastCalledWith(1);
    const notification = TestNotification.sent[0]!;
    notification.dispatchEvent(new Event("click"));
    expect(state.navigate).toHaveBeenCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: EnvironmentId.make("one"), threadId: "thread" },
    });
    state.mode = "sound";
    app.changeSettings();
    expect(state.badge).toHaveBeenLastCalledWith(0);
    expect(notification.close).toHaveBeenCalled();
  },
);

it.each(["hasPendingApprovals"] as const)(
  "notifies once per %s request, not again as queued runs start behind it",
  async (flag) => {
    await using app = await setup();
    app.start();
    const waiting = (turnId: string, pendingRequestId: string) =>
      shell({
        [flag]: true,
        pendingRequestId,
        latestTurn: { turnId, state: "running", completedAt: null },
      });
    state.shells.set("one", waiting("turn-1", "request-1"));
    state.shells.set("one", waiting("turn-2", "request-1"));
    state.shells.set("one", waiting("turn-2", "request-2"));
    const title = flag === "hasPendingApprovals" ? "Approval needed" : "Input needed";
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([title, title]);
  },
);

it.each([false])(
  "presents one completion when a monitor ends with a final wake (disconnected: %s)",
  async (disconnect) => {
    await using app = await setup();
    using _timers = fakeTimers();
    state.mode = "notifications-and-sound";
    app.start();
    const watching = (
      turnId: string,
      turnState: string,
      completedAt: string | null,
      latestRunBackgroundWake: boolean,
      pendingBackgroundTasks: ReadonlyArray<{ taskId: string; kind: "monitor" }>,
    ) => ({
      status: "live",
      snapshot: Option.some({
        threads: [
          {
            ...toV2ThreadShell({
              ...thread,
              latestTurn: { turnId, state: turnState, completedAt },
            }),
            latestRunBackgroundWake,
            pendingBackgroundTasks,
          },
        ],
      }),
    });
    const monitor = [{ taskId: "watch", kind: "monitor" as const }];
    const titles = () => TestNotification.sent.map(({ title }) => title);
    state.shells.set(
      "one",
      watching("turn", "completed", "2026-09-13T07:00:01.000Z", false, monitor),
    );
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
    expect(titles()).toEqual(["Thread completed"]);

    state.shells.set("one", watching("wake", "running", null, true, monitor));
    state.shells.set(
      "one",
      watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, monitor),
    );
    expect(titles()).toEqual(["Thread completed"]);

    // The adapter drains the roster before the final wake starts.
    state.shells.set("one", watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, []));
    expect(titles()).toEqual(["Thread completed"]);
    if (disconnect) {
      state.shells.set("one", {
        ...watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, []),
        status: "cached",
      });
      vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
      expect(titles()).toEqual(["Thread completed"]);
    }

    state.shells.set("one", watching("final", "running", null, false, []));
    vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
    state.shells.set("one", watching("final", "completed", "2026-09-13T07:00:11.000Z", false, []));
    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
    expect(titles()).toEqual(["Thread completed", "Thread completed"]);
    expect(state.sound).toHaveBeenCalledTimes(2);
  },
);

it.each(["hasPendingApprovals", "hasPendingUserInput"] as const)(
  "notifies for offline completion and %s once across reconnects",
  async (flag) => {
    await using app = await setup();
    const asking = { id: "asking", hasPendingApprovals: true };
    const offline = { id: "offline", [flag]: true };
    const done = {
      id: "done",
      latestTurn: {
        turnId: "done-turn",
        state: "completed",
        completedAt: "2026-09-13T07:00:00.000Z",
      },
    };
    state.shells.set("one", shell({ id: "working" }, { id: "asking" }, { id: "offline" }, done));
    app.start();
    state.shells.set("one", shell({ id: "working" }, asking, { id: "offline" }, done));
    state.shells.set("one", {
      ...shell({ id: "working" }, asking, { id: "offline" }, done),
      status: "cached",
    });

    const completed = {
      id: "working",
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    };
    state.shells.set("one", {
      ...shell(completed, asking, offline, done),
      status: "synchronizing",
    });
    state.shells.set("one", shell(completed, asking, offline, done));

    await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(3));
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([
      "Approval needed",
      "Thread completed",
      flag === "hasPendingApprovals" ? "Approval needed" : "Input needed",
    ]);
    state.shells.set("one", { ...shell(completed, asking, offline, done), status: "cached" });
    state.shells.set("one", shell(completed, asking, offline, done));
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([
      "Approval needed",
      "Thread completed",
      flag === "hasPendingApprovals" ? "Approval needed" : "Input needed",
    ]);
  },
);

it("closes a completion notification once the thread is read on another client", async () => {
  await using app = await setup();
  app.start();
  const completedAt = "2026-09-13T07:05:00.000Z";
  const completed = (lastVisitedAt: string | null) => ({
    status: "live",
    snapshot: Option.some({
      threads: [
        {
          ...toV2ThreadShell({
            ...thread,
            latestTurn: { turnId: "turn", state: "completed", completedAt },
          }),
          lastVisitedAt: lastVisitedAt === null ? null : DateTime.makeUnsafe(lastVisitedAt),
        },
      ],
    }),
  });
  state.shells.set("one", completed(null));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  const notification = TestNotification.sent[0]!;
  expect(notification.title).toBe("Thread completed");
  expect(state.badge).toHaveBeenLastCalledWith(1);

  state.shells.set("one", completed("2026-09-13T07:06:00.000Z"));
  expect(notification.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("stays quiet for finished turns but still alerts approvals when only notifying on need", async () => {
  await using app = await setup();
  state.mode = "notifications-and-sound";
  state.onlyWhenNeeded = true;
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    }),
  );
  state.shells.set("two", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Approval needed");
  expect(state.sound).toHaveBeenCalledTimes(1);
  expect(state.sound).toHaveBeenCalledWith("input", expect.any(Function));
});

it("clears the macOS badge on focus without withdrawing the clickable banner", async () => {
  await using app = await setup();
  const onNotificationBadgeClear = vi.fn<(_listener: () => void) => () => void>(() => () => {});
  using _bridge = stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
    onNotificationBadgeClear,
    revealWindow: async () => {},
  });
  app.start();
  state.shells.set("one", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  const first = TestNotification.sent[0]!;
  onNotificationBadgeClear.mock.calls[0]![0]();
  window.dispatchEvent(new Event("focus"));
  expect(state.badge).toHaveBeenLastCalledWith(0);
  expect(first.close).not.toHaveBeenCalled();

  state.shells.set("two", shell({ hasPendingApprovals: true }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
  expect(state.badge).toHaveBeenLastCalledWith(1);
  window.dispatchEvent(new Event("focus"));
  expect(first.close).not.toHaveBeenCalled();
  first.dispatchEvent(new Event("click"));
  expect(first.close).toHaveBeenCalledOnce();
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: { environmentId: EnvironmentId.make("one"), threadId: "thread" },
  });
  const second = TestNotification.sent[1]!;
  expect(second.close).not.toHaveBeenCalled();
  state.shells.set("two", shell({ hasPendingApprovals: true, pendingRequestId: "request-2" }));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(3));
  const replacement = TestNotification.sent[2]!;
  expect(replacement.tag).not.toBe(second.tag);
  second.dispatchEvent(new Event("close"));
  expect(state.badge).toHaveBeenLastCalledWith(1);
  window.dispatchEvent(new Event("focus"));
  app.openThread("two", "thread");
  expect(replacement.close).toHaveBeenCalledOnce();
});

it("gives each Windows notification for a thread its own tag and closes the previous one", async () => {
  await using app = await setup();
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  app.start();
  const waiting = (pendingRequestId: string) =>
    shell({ hasPendingApprovals: true, pendingRequestId });
  state.shells.set("one", waiting("request-1"));
  state.shells.set("one", waiting("request-2"));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(2));
  const [first, second] = TestNotification.sent;
  expect(second!.tag).not.toBe(first!.tag);
  expect(first!.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(1);
  second!.dispatchEvent(new Event("click"));
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: { environmentId: EnvironmentId.make("one"), threadId: "thread" },
  });
});

it("follows this tab's project filter without replaying suppressed alerts", async () => {
  await using app = await setup();
  app.start();
  const completed = (turnId: string, completedAt: string) =>
    shell({ latestTurn: { turnId, state: "completed", completedAt } });
  const titles = () => TestNotification.sent.map(({ title }) => title);

  useUiStateStore.setState({ sidebarProjectScopeKeys: ["one:/repo/other"] });
  state.shells.set("one", completed("turn", "2026-09-13T07:00:01.000Z"));
  expect(titles()).toEqual([]);
  expect(state.sound).not.toHaveBeenCalled();

  useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
  expect(titles()).toEqual([]);

  state.shells.set(
    "one",
    shell({ latestTurn: { turnId: "next", state: "running", completedAt: null } }),
  );
  state.shells.set("one", completed("next", "2026-09-13T07:00:05.000Z"));
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(titles()).toEqual(["Thread completed"]);

  useUiStateStore.setState({ sidebarProjectScopeKeys: ["one:/repo/other"] });
  expect(TestNotification.sent[0]!.close).toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
});

it("notifies like the sidebar when the filtered project has not loaded", async () => {
  await using app = await setup();
  useUiStateStore.setState({ sidebarProjectScopeKeys: ["offline:/repo/elsewhere"] });
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" },
    }),
  );
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Thread completed"]);
});

const sideChat = (latestTurn: (typeof thread)["latestTurn"], hasPendingApprovals = false) => ({
  status: "live",
  snapshot: Option.some({
    threads: [
      toV2ThreadShell({ ...thread, id: "parent" }),
      {
        ...toV2ThreadShell({
          ...thread,
          id: "side-chat",
          title: "Side question",
          latestTurn,
          hasPendingApprovals,
        }),
        lineage: {
          rootThreadId: "parent",
          parentThreadId: "parent",
          relationshipToParent: "fork",
          sideChat: true,
        },
      },
    ],
  }),
});

it("notifies when a side chat finishes", async () => {
  await using app = await setup();
  state.shells.set("one", sideChat(thread.latestTurn));
  app.start();
  // Its requests notify through the parent, so only the result is its own.
  state.shells.set("one", sideChat(thread.latestTurn, true));
  state.shells.set(
    "one",
    sideChat({ turnId: "turn", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" }),
  );
  await vi.waitFor(() => expect(TestNotification.sent).toHaveLength(1));
  expect(TestNotification.sent[0]?.title).toBe("Thread completed");
  expect(TestNotification.sent[0]?.options.body).toBe("Side question");
  TestNotification.sent[0]!.dispatchEvent(new Event("click"));
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: { environmentId: EnvironmentId.make("one"), threadId: "parent" },
  });
});

it.each(["macOS notification", "toast"])(
  "closes a side chat's %s when its parent opens with it in the panel",
  async (surface) => {
    await using app = await setup();
    using _bridge = stubGlobal("desktopBridge", {
      getClientPlatform: () => "darwin",
      onNotificationBadgeClear: () => () => {},
      revealWindow: async () => {},
    });
    const parentRef = {
      environmentId: EnvironmentId.make("one"),
      threadId: ThreadId.make("parent"),
    };
    useRightPanelStore.getState().openThread(parentRef, ThreadId.make("side-chat"));
    await using cleanup = new AsyncDisposableStack();
    cleanup.defer(() => useRightPanelStore.getState().removeThread(parentRef));
    state.inApp = true;
    focused = surface === "toast";
    state.toast.mockReturnValue("side-chat-toast");
    state.shells.set("one", sideChat(thread.latestTurn));
    app.start();
    app.openThread("one", "elsewhere");
    state.shells.set(
      "one",
      sideChat({ turnId: "turn", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" }),
    );
    const sent = () => (surface === "toast" ? state.toast.mock.calls : TestNotification.sent);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));

    focused = true;
    window.dispatchEvent(new Event("focus"));
    app.openThread("one", "parent");
    if (surface === "toast") expect(state.closeToast).toHaveBeenCalledWith("side-chat-toast");
    else expect(TestNotification.sent[0]!.close).toHaveBeenCalledOnce();
  },
);
