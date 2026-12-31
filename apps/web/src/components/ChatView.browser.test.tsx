import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/index.css";
import "~/components/ChatView";
import { deriveTimelineWorking } from "~/components/ChatView.logic";
import { environmentCatalog } from "~/connection/catalog";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadDetails } from "~/state/threads";
import {
  composerFileNeedsReattach,
  DraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { buildMessageContext } from "~/lib/composerContextRecords";
import {
  forgetVoiceRecording,
  readVoiceRecording,
  saveVoiceRecording,
} from "~/lib/voiceRecordingStore";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  addPreparingComposerImages,
  removePreparingComposerImages,
} from "~/components/chat/preparingComposerImages";
import { buildAskAboutPullRequestHandoff } from "~/components/pullRequest/pullRequestDetail.logic";
import { writeHandoffToComposer } from "~/components/pullRequest/usePullRequestActions";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  pushThreadEvent,
  rejectPendingCommand,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { trackPendingWorkspaceDefault } from "~/lib/draftWorkspaceDefaults";
import { act, stubGlobal } from "../../test/render";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

// One input event, where typing a key at a time takes seconds on a loaded CI runner.
const insertText = (text: string) => cdp().send("Input.insertText", { text });

// The runner can start at 414px when one test is selected. Exercise desktop
// controls at desktop width without affecting subsequent phone tests.
async function desktopViewport(): Promise<AsyncDisposable> {
  const { innerWidth: width, innerHeight: height } = window;
  const resize = width < 1200;
  if (resize) await page.viewport(1440, 960);
  return {
    async [Symbol.asyncDispose]() {
      if (resize) await page.viewport(width, height);
    },
  };
}

class LaunchRefused extends Schema.TaggedError<LaunchRefused>()("LaunchRefused", {}) {}

it("quick-create opens a separate, reversible, temporary no-project draft with the current GPT's low + Fast", async () => {
  const scratch = ProjectId.make("qh-scratch");
  const existing = threadWithHistory("normal-task", 3);
  const choices = (id: string, options: string[]) => ({
    type: "select",
    id,
    label: id,
    options: options.map((value) => ({ id: value, label: value })),
  });
  using _environment = installFakeEnvironment([existing], {
    qhTemporaryThreads: true,
    qhModeControl: true,
    qhTaskControls: true,
    scratchWorkspaceRoot: "/workspace/scratch",
    extraProjects: [{ id: scratch, title: "scratch" }],
    providers: [
      {
        ...CODEX_PROVIDER,
        models: [
          ...CODEX_PROVIDER.models,
          {
            slug: "gpt-6.3-astra",
            name: "6.3 Astra",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                choices("reasoningEffort", [
                  "low",
                  "medium",
                  "high",
                  "xhigh",
                  "max",
                  "ultra",
                  "persistent",
                ]),
                choices("serviceTier", ["default", "priority"]),
              ],
            },
          },
        ],
      },
    ],
  });
  using _scratch = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
    Effect.succeed({ projectId: scratch }),
  );
  await page.viewport(1440, 960);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${existing.id}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("Answer 2 for normal-task.")).toBeVisible();
  const newChat = page.getByRole("button", { name: "New thread", exact: true });
  await newChat.click();
  const current = () => app.router.state.location.pathname;
  await vi.waitFor(() => expect(current()).toMatch(/^\/draft\//));
  const id = DraftId.make(decodeURIComponent(current().split("/").pop()!));
  const drafts = () => useComposerDraftStore.getState();
  const session = () => drafts().getDraftSession(id);
  expect(session()).toMatchObject({ projectId: scratch, qhTemporary: true });
  await expect.element(editor).toBeVisible();
  const temporary = () => document.querySelector("div[data-qh-temporary=true]");
  await vi.waitFor(() => expect(temporary()).not.toBeNull());
  const toggle = () =>
    document.querySelector<HTMLButtonElement>(
      "button[data-qh-temporary]:is([data-qh-panel-toggles] button,form button)",
    )!;
  await vi.waitFor(() => expect(toggle()?.getAttribute("aria-pressed")).toBe("true"));
  const selection = () =>
    Object.values(drafts().getComposerDraft(id)?.modelSelectionByProvider ?? {}).find(
      (entry) => entry?.model === "gpt-6.3-astra",
    );
  expect(selection()?.options).toEqual(
    expect.arrayContaining([
      { id: "reasoningEffort", value: "low" },
      { id: "serviceTier", value: "priority" },
    ]),
  );
  await editor.click();
  const mode = () => document.querySelector<HTMLButtonElement>("button[data-qh-mode-switch]")!;
  await vi.waitFor(() => expect(mode()?.getAttribute("aria-checked")).toBe("true"));
  const currentModel = document.querySelector<HTMLElement>("[data-qh-current-model]")!;
  expect(currentModel.textContent).toContain("6.3 Astra");
  const controls = currentModel.closest("[data-qh-floating]")!;
  const active = currentModel.closest("[data-qh-current-settings]")!;
  const modes = controls.querySelector("[data-qh-mode-group]")!;
  expect(active.nextElementSibling).toBe(modes);
  expect(active.querySelector("[data-qh-panel-effort]")).not.toBeNull();
  const currentSpeed = () => active.querySelector("[data-qh-current-speed]");
  const preset = () =>
    controls.querySelector<HTMLButtonElement>('[data-qh-preset="gpt-6.3-astra"]')!;
  const presetSpeed = () => preset().querySelector("[data-qh-model-traits] svg");
  expect(currentSpeed()?.querySelector("svg")).not.toBeNull();
  expect(currentSpeed()?.textContent).toBe("");
  expect(currentModel.textContent).not.toContain("Fast");
  expect(
    currentModel.querySelector("button[data-qh-model-current-choice]")?.getAttribute("aria-label"),
  ).toContain("Fast");
  const optionRoot = '[data-qh-preset-option="gpt-6.3-astra"]';
  const configure = controls.querySelector<HTMLButtonElement>("[data-qh-model-edit] button")!;
  await userEvent.click(configure);
  const settings = (selector: string) =>
    document.querySelector<HTMLElement>(optionRoot + " " + selector)!;
  await vi.waitFor(() => expect(settings("[data-qh-preset-effort]")).not.toBeNull());
  await userEvent.click(settings("[data-qh-preset-effort]"));
  await userEvent.click(page.getByRole("option", { name: "high", exact: true }));
  const chooseSpeed = () => settings("[data-qh-preset-speed]");
  if (chooseSpeed().getAttribute("aria-pressed") !== "true") await userEvent.click(chooseSpeed());
  await vi.waitFor(() => expect(presetSpeed()).not.toBeNull());
  expect(preset().textContent).toContain("high");
  expect(preset().getAttribute("aria-pressed")).toBe("false");
  expect(selection()?.options).toContainEqual({ id: "reasoningEffort", value: "low" });
  const fixed = window.localStorage.getItem("qh.favoritePresets.v1");
  expect(fixed).toContain("high");
  await userEvent.click(configure);
  await vi.waitFor(() => expect(settings("[data-qh-preset-effort]")).toBeNull());
  expect(modes.contains(mode())).toBe(true);
  expect(modes.contains(toggle())).toBe(true);
  expect(modes.nextElementSibling?.hasAttribute("data-qh-panel-models")).toBe(true);
  expect(controls.querySelector("[data-qh-favorites-toggle]")).toBeNull();
  expect(controls.querySelector("[data-qh-inline-note-text]")).toBeNull();
  const fast = () => modes.querySelector<HTMLButtonElement>("button[data-ql-speed-choice]")!;
  await userEvent.click(fast());
  await vi.waitFor(() => expect(fast().getAttribute("aria-pressed")).toBe("false"));
  expect(currentSpeed()).toBeNull();
  expect(presetSpeed()).not.toBeNull();
  expect(window.localStorage.getItem("qh.favoritePresets.v1")).toBe(fixed);
  expect(currentModel.textContent).not.toContain("Fast");
  expect(mode().getAttribute("aria-checked")).toBe("true");
  expect(session()?.qhTemporary).toBe(true);
  await userEvent.click(fast());
  await vi.waitFor(() => expect(fast().getAttribute("aria-pressed")).toBe("true"));
  expect(currentSpeed()?.getAttribute("data-qh-current-speed")).toBe("Fast");
  expect(presetSpeed()).not.toBeNull();
  expect(controls.querySelectorAll("button[data-qh-temporary]")).toHaveLength(1);
  expect(document.querySelector("form button[data-qh-temporary]")).toBeNull();
  const taskSwitch = (key: string) =>
    document.querySelector<HTMLButtonElement>(`button[data-qh-mode-switch="${key}"]`)!;
  expect(document.querySelectorAll("button[data-qh-mode-switch]")).toHaveLength(3);
  expect(taskSwitch("qhMultiReview").getAttribute("aria-checked")).toBe("false");
  expect(taskSwitch("qhLargeTask").getAttribute("aria-checked")).toBe("false");
  await userEvent.click(taskSwitch("qhLargeTask"));
  await vi.waitFor(() => expect(session()?.qhLargeTask).toBe(true));
  expect(taskSwitch("qhMultiReview").getAttribute("aria-checked")).toBe("false");
  expect(mode().getAttribute("aria-checked")).toBe("true");
  expect(currentModel.closest("[data-qh-panel-models]")).toBeNull();
  const effort = (value: string) =>
    document.querySelector<HTMLInputElement>(
      '[data-ql-effort-slider] input[value="' + value + '"]',
    )!;
  await userEvent.click(effort("persistent"));
  await vi.waitFor(() => expect(effort("persistent").checked).toBe(true));
  expect(effort("persistent").closest("[data-qh-band]")?.getAttribute("data-qh-band")).toBe(
    "persistent",
  );
  expect(preset().textContent).toContain("high");
  expect(window.localStorage.getItem("qh.favoritePresets.v1")).toBe(fixed);
  await userEvent.click(fast());
  await vi.waitFor(() => expect(fast().getAttribute("aria-pressed")).toBe("false"));
  await userEvent.click(preset());
  await vi.waitFor(() => expect(effort("high").checked).toBe(true));
  expect(fast().getAttribute("aria-pressed")).toBe("true");
  expect(preset().getAttribute("aria-pressed")).toBe("true");
  expect(selection()?.options).toEqual(
    expect.arrayContaining([
      { id: "reasoningEffort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ]),
  );
  await userEvent.click(effort("low"));
  await vi.waitFor(() => expect(effort("low").checked).toBe(true));
  const box = () => document.querySelector<HTMLElement>("[data-qh-inline-input]")!;
  expect(box().getBoundingClientRect().height).toBeLessThan(75);
  await editor.click();
  await insertText("Preserve this draft");
  await userEvent.click(mode());
  await vi.waitFor(() => expect(session()?.qhMode).toBe(false));
  await expect.element(editor).toHaveTextContent("Preserve this draft");
  await userEvent.click(toggle());
  await vi.waitFor(() => expect(temporary()).toBeNull());
  expect(session()?.qhTemporary).not.toBe(true);
  await vi.waitFor(() => expect(toggle()?.getAttribute("aria-pressed")).toBe("false"));
  await expect.element(editor).toHaveTextContent("Preserve this draft");
  await userEvent.click(toggle());
  await vi.waitFor(() => expect(temporary()).not.toBeNull());
  await expect.element(editor).toHaveTextContent("Preserve this draft");
  await editor.click();
  await userEvent.keyboard("{Control>}n{/Control}");
  await vi.waitFor(() => expect(current()).not.toContain(id));
  expect(current()).toMatch(/^\/draft\//);
  const other = DraftId.make(decodeURIComponent(current().split("/").pop()!));
  await vi.waitFor(() =>
    expect(document.querySelector('[data-qh-preset="gpt-6.3-astra"]')?.textContent).toContain(
      "high",
    ),
  );
  expect(window.localStorage.getItem("qh.favoritePresets.v1")).toBe(fixed);
  expect(drafts().getDraftSession(other)).toMatchObject({ projectId: scratch, qhTemporary: true });
  expect(drafts().getComposerDraft(id)?.prompt).toBe("Preserve this draft");
  await vi.waitFor(() => expect(mode()?.getAttribute("aria-checked")).toBe("true"));
  expect(taskSwitch("qhLargeTask").getAttribute("aria-checked")).toBe("false");
  expect(taskSwitch("qhMultiReview").getAttribute("aria-checked")).toBe("false");
  await userEvent.click(taskSwitch("qhMultiReview"));
  await vi.waitFor(() => expect(drafts().getDraftSession(other)?.qhMultiReview).toBe(true));
  expect(drafts().getDraftSession(id)?.qhLargeTask).toBe(true);
  expect(drafts().getDraftSession(id)?.qhMultiReview).not.toBe(true);
  await userEvent.click(mode());
  await vi.waitFor(() => expect(drafts().getDraftSession(other)?.qhMode).toBe(false));
  await expect.element(editor).not.toHaveTextContent("Preserve this draft");
  using launch = holdRpc<OrchestrationV2ThreadLaunchInput>(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    Effect.fail(new LaunchRefused()),
  );
  await editor.click();
  await userEvent.click(document.querySelector("[data-qh-edit-draft-title]")!);
  await userEvent.fill(
    document.querySelector<HTMLInputElement>('input[placeholder="Automatic title"]')!,
    "Chosen title",
  );
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(drafts().getDraftSession(other)?.qhDraftTitle).toBe("Chosen title"),
  );
  await editor.click();
  await insertText("Verify the new thread");
  await userEvent.keyboard("{Enter}");
  try {
    await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
    expect(launch.calls[0]).toMatchObject({
      projectId: scratch,
      title: "Chosen title",
      qhMode: false,
      qhMultiReview: true,
      generateTitle: false,
      qhTemporary: true,
      modelSelection: {
        model: "gpt-6.3-astra",
        options: expect.arrayContaining([
          { id: "reasoningEffort", value: "low" },
          { id: "serviceTier", value: "priority" },
        ]),
      },
    });
  } finally {
    launch.release();
  }
});

it("shows the evolution and workspace, keeping the details card closed until explicitly opened", async () => {
  const normal = {
    ...threadWithHistory("progress", 5),
    title: "【临时】Thread progress",
    temporary: true,
  };
  using _environment = installFakeEnvironment([normal], { qhTemporaryThreads: true });
  using _folders = answerRpc(WS_METHODS.projectsListEntries, () =>
    Effect.succeed({
      entries: [
        { path: "docs", kind: "directory" },
        { path: "docs/notes.md", kind: "file" },
        { path: "项目.md", kind: "file" },
      ],
      truncated: false,
    }),
  );
  await page.viewport(1520, 960);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${normal.id}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await expect.element(page.getByText("Answer 4 for progress.")).toBeVisible();
  const details = page.getByLabelText("Toggle thread details panel").first();
  await expect.element(details).toHaveAttribute("aria-pressed", "false");
  await details.click();
  await expect.element(details).toHaveAttribute("aria-pressed", "true");
  await details.click();
  await expect.element(details).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "项目对话与 Agent 层级图" }).first().click();
  const evolution = page.getByRole("button", { name: "当前对话演变" });
  await expect.element(evolution).toHaveAttribute("aria-expanded", "false");
  await evolution.click();
  await vi.waitFor(() =>
    expect(document.querySelector("[data-qh-evolution]")?.textContent).toContain(
      "progress: question 4",
    ),
  );
  for (const i of [0, 2])
    expect(document.querySelector("[data-qh-evolution]")?.textContent).toContain(
      "progress: question " + i,
    );
  await page.getByLabelText("关闭层级图侧栏").first().click();
  await page.getByLabelText("文件夹路径与层级").first().click();
  await vi.waitFor(() =>
    expect(document.querySelector("[data-qh-file-path]")?.textContent).toContain(
      "/workspace/render",
    ),
  );
  const entry = () =>
    Array.from(document.querySelectorAll("*")).find((host) =>
      host.shadowRoot?.querySelector('[data-item-path="项目.md"]'),
    );
  await vi.waitFor(() => expect(entry()).toBeDefined());
  expect(document.querySelector("div[data-qh-temporary=true]")?.contains(entry()!)).toBe(true);
  expect(app.router.state.location.pathname).toContain(normal.id);
});

/** Holds every call to `method` until `release`, then ends it with `end`, until disposed. */
function holdRpc<Input>(method: string, end: Effect.Effect<never, Error>) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Input[] = [];
  const answer = answerRpc(method, (input: Input) => {
    calls.push(input);
    return Effect.promise(() => held).pipe(Effect.andThen(end));
  });
  return { calls, release, [Symbol.dispose]: () => answer[Symbol.dispose]() };
}

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Null runs the real compression; a test sets it to hold an image in preparation.
const compression = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock(import("~/lib/imageCompression"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    prepareImageForAttachment: async (...args) => {
      await compression.gate;
      return actual.prepareImageForAttachment(...args);
    },
  };
});

it("a new draft does not load its reserved thread before the server lists it", async () => {
  using _environment = installFakeEnvironment([]);
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  const draftId = DraftId.make("draft-27443");
  const threadId = ThreadId.make("thread-27443");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, { threadId });

  await using _app = await openApp(`/draft/${draftId}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // The shell snapshot has arrived once the sidebar lists the project, so the connection is up.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const threadRequests = fetchSpy.mock.calls
    .map(([input]) => String(input instanceof Request ? input.url : input))
    .filter((url) => url.includes(`/api/orchestration/threads/${threadId}/`));
  // A 404 here marks the thread deleted, and the view never loads it once the send creates it.
  expect(threadRequests).toEqual([]);
});

it("a first New worktree send reaches launch while Git status is pending", async () => {
  using _environment = installFakeEnvironment([]);
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  using launch = holdRpc<OrchestrationV2ThreadLaunchInput>(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    Effect.fail(new LaunchRefused()),
  );
  const draftId = DraftId.make("draft-git-status-pending");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-git-status-pending"),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  await using _app = await openApp(`/draft/${draftId}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("Start without waiting for status");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
  expect(launch.calls[0]?.workspaceStrategy).toEqual({ type: "worktree" });
  const projectCheck = page.getByText("Check project and base branch", { exact: true }).first();
  await expect.element(projectCheck).toBeVisible();
  const setup = page.getByRole("region", { name: "Worktree setup" });
  await expect.element(setup.getByText("Check out files")).toBeVisible();
  await expect.element(setup.getByText("Start agent")).toBeVisible();
  await userEvent.click(setup.getByRole("button", { name: "Details" }));
  await expect.element(setup.getByText("Project", { exact: true })).toBeVisible();
  launch.release();
  await expect.element(projectCheck).not.toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("Start without waiting for status");
});

it("reports a first send that stopped because the user left, and keeps the draft", async () => {
  using _environment = installFakeEnvironment([]);
  const workspace = Promise.withResolvers<{
    envMode: "local" | "worktree";
    startFromOrigin: boolean;
  }>();
  // A worktree launch waits for the project's layout commands.
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  const draftId = DraftId.make("draft-leave-after-send");
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const other = threadWithHistory("leave-after-send-other", 1);
  useComposerDraftStore.getState().setProjectDraftThreadId(projectRef, draftId, {
    threadId: ThreadId.make("thread-leave-after-send"),
    envMode: "local",
  });
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  const launch = vi.fn(() => Effect.never);
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, launch);
  await using app = await openApp(`/draft/${draftId}`);
  trackPendingWorkspaceDefault(
    draftId,
    projectRef,
    { envMode: "local", startFromOrigin: false },
    workspace.promise,
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("send after leaving");
  await userEvent.keyboard("{Enter}");
  await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${other.id}`),
  );
  workspace.resolve({ envMode: "worktree", startFromOrigin: false });
  await expect.element(page.getByText("Message not sent")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Open draft", exact: true }));
  await expect.element(editor).toHaveTextContent("send after leaving");
  expect(launch).not.toHaveBeenCalled();

  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  await expect.element(page.getByText("Message not sent")).not.toBeInTheDocument();
});

it("a waiting send follows Auto balance to another machine, but not a project switch", async () => {
  await using _viewport = await desktopViewport();
  const other = EnvironmentId.make("environment-render-other");
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: ProjectId.make("project-docs"), title: "docs" }],
    repositoryIdentity: {
      canonicalKey: "github.com/render/render",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/render/render",
      },
    },
  });
  let busy = other;
  let reading: Promise<unknown> = Promise.resolve();
  using _resources = answerRpc(WS_METHODS.serverGetHostResources, (_input, environmentId) =>
    Effect.promise(() => reading).pipe(
      Effect.as({
        sampledAt: 0,
        cpuUtilization: environmentId === busy ? 0.9 : 0.1,
        cpuCount: 8,
        availableMemoryBytes: 8_000,
        totalMemoryBytes: 16_000,
      }),
    ),
  );
  const launchedOn: EnvironmentId[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (_input, environmentId) => {
    launchedOn.push(environmentId);
    return Effect.never;
  });
  const draftId = DraftId.make("draft-auto-moves");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-auto-moves"),
      envMode: "local",
      workspaceExplicit: true,
    });
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(async () => {
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, other);
  });
  await using app = await openApp(`/draft/${draftId}`);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    loadBalancingEnabled: true,
  });
  const connectionId = "bearer:other";
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId: other, label: "Other", connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId: other,
        label: "Other",
        httpBaseUrl: "http://other.test",
        wsBaseUrl: "ws://other.test",
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  const draft = () => useComposerDraftStore.getState().getDraftSession(draftId);
  await vi.waitFor(() => expect(draft()?.loadBalancedEnvironmentId).toBe(ENVIRONMENT_ID));
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("run where there is room");
  busy = ENVIRONMENT_ID;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launchedOn).toEqual([other]));
  expect(page.getByText("Message not sent").query()).toBeNull();

  using _files = answerRpc(WS_METHODS.projectsReadFile, () =>
    Effect.succeed({
      relativePath: "t3.json",
      contents: "",
      byteLength: 0,
      truncated: false,
      exists: false,
    }),
  );
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const store = useComposerDraftStore.getState();
  const changedNotice = page.getByText(/^Draft changed while preparing this message/);
  for (const wait of ["pick", "base"] as const) {
    const switched = DraftId.make(`draft-project-switch-${wait}`);
    const loaded = Promise.withResolvers<void>();
    store.setProjectDraftThreadId(projectRef, switched, {
      threadId: ThreadId.make(`thread-project-switch-${wait}`),
      envMode: "worktree",
      workspaceExplicit: true,
      environmentSelection: "auto",
      loadBalancedEnvironmentId: ENVIRONMENT_ID,
    });
    // A model picked by hand moves along, so the switch itself is no edit.
    store.setModelSelection(
      switched,
      { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      { explicit: true },
    );
    const listRefs = vi.fn((_input: never, _environmentId: EnvironmentId) =>
      Effect.promise(() => loaded.promise).pipe(Effect.as({ refs: [] })),
    );
    using _refs = answerRpc(WS_METHODS.vcsListRefs, listRefs);
    if (wait === "pick") reading = loaded.promise;
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId: switched } });
    await expect.element(editor).toHaveTextContent("");
    await userEvent.click(editor);
    await insertText("start in the right place");
    await userEvent.keyboard("{Enter}");
    if (wait === "base")
      await vi.waitFor(() => expect(listRefs).toHaveBeenCalledWith(expect.anything(), other));
    await userEvent.click(page.getByRole("combobox", { name: "render" }));
    await userEvent.click(page.getByRole("option", { name: /docs\s*On / }));
    await vi.waitFor(() => expect(store.getDraftSession(switched)?.environmentId).toBe(other));
    loaded.resolve();
    // The message was meant for the first project, so nothing may start in the picked one.
    await expect.element(changedNotice).toBeVisible();
    expect(launchedOn).toEqual([other]);
  }
});

it.each(["image only", "text with an image"] as const)(
  "a failed first send (%s) keeps the new draft and lets the user copy any failed message text",
  async (kind) => {
    using _environment = installFakeEnvironment([]);
    const slug = kind.replaceAll(" ", "-");
    const draftId = DraftId.make(`draft-${slug}-refused`);
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
        threadId: ThreadId.make(`thread-${slug}-refused`),
      });
    // A refusal fails at once; an interrupted launch would wait for a reconnect and be resent.
    using launch = holdRpc(
      ORCHESTRATION_V2_WS_METHODS.launchThread,
      Effect.fail(new LaunchRefused()),
    );
    await using _app = await openApp(`/draft/${draftId}`);
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    // The send needs the project, which arrives with the shell snapshot.
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    // Each case starts blank, so the pasted image sits beside the text rather than inline.
    expect(editor.element().textContent).toBe("");
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
    if (kind === "text with an image") await insertText("Describe this");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
    await userEvent.keyboard("next draft");
    await expect.element(editor).toHaveTextContent("next draft");
    launch.release();

    await expect.element(page.getByText("Message not sent")).toBeVisible();
    await expect.element(editor).toHaveTextContent("next draft");
    if (kind === "image only") {
      // With no text there is nothing to copy.
      expect(page.getByText("Copy message", { exact: true }).query()).toBeNull();
      return;
    }

    const copied = new DataTransfer();
    using _copyText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => {
        copied.setData("text/plain", text);
      });
    using _copy = vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type.startsWith("image/")) copied.items.add(new File([blob], "shot.png", { type }));
          else copied.setData(type, await blob.text());
        }
      }
    });
    await page.getByRole("button", { name: "Copy message", exact: true }).click();
    await vi.waitFor(() => expect(copied.getData("text/plain")).toContain("Describe this"));
    await editor.click();
    await act(() =>
      editor
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }),
        ),
    );
    expect(editor.element().textContent).toContain("Describe this");
    await vi.waitFor(() =>
      expect(page.getByRole("img", { name: "shot.png" }).elements()).toHaveLength(1),
    );
  },
);

it.each(["new", "existing"] as const)(
  "Enter while an image compresses shows a cancellable banner, cancels on edit or Esc, and still sends after leaving a %s thread",
  async (kind) => {
    const thread = threadWithHistory(`upload-wait-${kind}`, 1);
    const other = threadWithHistory(`upload-wait-other-${kind}`, 1);
    using _environment = installFakeEnvironment(kind === "existing" ? [thread, other] : [other], {
      acceptCommands: true,
    });
    const draftId = DraftId.make(`draft-upload-wait-${kind}`);
    if (kind === "new") {
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
          threadId: thread.id,
        });
    }
    using launch = holdRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, Effect.interrupt);
    await using app = await openApp(
      kind === "new" ? `/draft/${draftId}` : `/${ENVIRONMENT_ID}/${thread.id}`,
    );
    const compressed = Promise.withResolvers<void>();
    compression.gate = compressed.promise;
    using _compression = { [Symbol.dispose]: () => (compression.gate = null) };
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );

    // Enter arms the send and shows the banner plus a disabled spinner button.
    await userEvent.keyboard("check image{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    const waitingButton = page.getByRole("button", { name: "Sending when ready", exact: true });
    await expect.element(waitingButton).toBeDisabled();
    await expect.element(waitingButton).toHaveAttribute("aria-busy", "true");

    // Typing disarms the queued send and keeps the edit.
    await userEvent.keyboard(" now");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();
    await expect.element(editor).toHaveTextContent("check image now");

    // Enter arms again; Esc cancels cleanly.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();

    // Enter arms again; leaving the thread still sends once the image is ready.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
    await expect.element(page.getByText(`Answer 0 for upload-wait-other-${kind}.`)).toBeVisible();

    compressed.resolve();
    await vi.waitFor(() => {
      if (kind === "new") {
        expect(launch.calls).toHaveLength(1);
      } else {
        expect(dispatchedCommands()).toContainEqual(
          expect.objectContaining({
            type: "message.dispatch",
            threadId: thread.id,
            attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
          }),
        );
      }
    });
    launch.release();
  },
);

it("a file picked after the phone composer collapses still attaches", async () => {
  const thread = threadWithHistory("thread-40993", 1);
  using _environment = installFakeEnvironment([thread]);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await page.getByRole("button", { name: "Expand composer" }).click();
  await userEvent.click(editor);
  await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  expect(input).not.toBeNull();

  // Opening the native picker blurs the editor, which collapses the phone composer.
  (editor.element() as HTMLElement).blur();
  await expect.element(page.getByRole("button", { name: "Attach files" })).not.toBeInTheDocument();
  const files = new DataTransfer();
  files.items.add(new File([PNG], "picked.png", { type: "image/png" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));

  const preview = page.getByRole("button", { name: "Preview picked.png" });
  await expect.element(preview).toBeVisible();
  // The button names the image in the collapsed strip. Its thumbnail has alt="".
  await vi.waitFor(() => {
    const thumbnail = preview.element().querySelector("img");
    expect(thumbnail?.naturalWidth).toBeGreaterThan(0);
    expect(thumbnail?.offsetWidth).toBeGreaterThan(0);
  });
  await page.getByRole("button", { name: "Expand composer" }).click();
  await expect.element(page.getByRole("img", { name: "picked.png" })).toBeVisible();
});

it("a stashed prompt ending in a file chip restores with the chip", async () => {
  using _environment = installFakeEnvironment([]);
  const draftId = DraftId.make("draft-28338");
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    threadId: ThreadId.make("thread-28338"),
  });
  drafts.setPrompt(draftId, "Check [package.json](package.json) ");
  await using _app = await openApp(`/draft/${draftId}`);
  const chip = page.getByRole("button", { name: "Preview package.json" });
  await expect.element(chip).toBeVisible();
  // The stash shortcut is a no-op until the shell snapshot lists the project.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await expect.element(chip).not.toBeInTheDocument();
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");

  await vi.waitFor(() => expect(editor.element().textContent).toContain("Check"));
  expect(editor.element().textContent).not.toContain("[package.json](package.json)");
  await expect.element(chip).toBeVisible();
});

// regression: #52584 "Ask a question" left the caret before the pull request chip, so `/` opened no menu
it("a draft opened with a pull request chip starts with the caret after the chip", async () => {
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/");
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  // Mirrors "Ask a question": open a new draft, then write the handoff once navigation resolves.
  const draftId = DraftId.make("draft-52584");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-52584"),
    });
  await act(async () => {
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId } });
    writeHandoffToComposer(
      draftId,
      buildAskAboutPullRequestHandoff({
        number: 7,
        title: "Change README",
        url: "https://github.com/acme/widgets/pull/7",
        headBranch: "feature",
        baseBranch: "main",
        state: "open",
        isDraft: false,
      }),
    );
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor.getByRole("button", { name: /#7/ })).toBeVisible();
  await expect.element(editor).toHaveFocus();

  await insertText("/");
  // Typed text belongs after the chip; before it, `/` touches the chip's link and reads as a path.
  await vi.waitFor(() => expect(editor.element().textContent?.trimEnd().endsWith("/")).toBe(true));
});

it("a rejected send leaves the timeline when a new draft was typed meanwhile", async () => {
  await using _viewport = await desktopViewport();
  const thread = threadWithHistory("rejected-send", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.element(page.getByText("Failed prompt")).toBeVisible();
  await userEvent.keyboard("Next draft");

  await rejectPendingCommand("Attachment 'sample.png' cannot be sent.");

  await expect.element(page.getByText("Attachment 'sample.png' cannot be sent.")).toBeVisible();
  await expect.element(page.getByText("Failed prompt")).not.toBeInTheDocument();
  expect(editor.element().textContent).toContain("Next draft");
});

it.each(["accepted", "rejected", "newer pick"] as const)(
  "applies a changed permission before sending the next turn and respects the host (%s)",
  async (outcome) => {
    const thread = {
      ...threadWithHistory("permissions-next-turn-" + outcome, 1),
      runtimeMode: "approval-required" as const,
    };
    const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
    const draftMode = () => useComposerDraftStore.getState().getComposerDraft(target)?.runtimeMode;
    using _environment = installFakeEnvironment([thread], {
      acceptCommands: true,
      holdCommand: (command) => {
        if (command.type !== "thread.runtime-mode.set") return false;
        if (outcome === "newer pick")
          useComposerDraftStore.getState().setRuntimeMode(target, "auto");
        return outcome === "rejected";
      },
    });
    await page.viewport(1400, 900);
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await page.getByRole("button", { name: "Permissions: Supervised" }).click();
    await page.getByRole("menuitemradio", { name: "Full access" }).click();
    await expect
      .element(page.getByRole("button", { name: "Permissions: Full access" }))
      .toBeVisible();
    await userEvent.click(page.getByTestId("composer-editor"));
    await userEvent.keyboard("review{Enter}");
    if (outcome === "rejected") {
      await vi.waitFor(() =>
        expect(dispatchedCommands().some((c) => c.type === "thread.runtime-mode.set")).toBe(true),
      );
      await rejectPendingCommand("Permission change refused.");
      await expect.element(page.getByText("Permission change refused.")).toBeVisible();
      expect(draftMode()).toBe("full-access");
      expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
      return;
    }
    await vi.waitFor(() =>
      expect(
        dispatchedCommands().filter(
          (c) => c.type === "thread.runtime-mode.set" || c.type === "message.dispatch",
        ),
      ).toEqual([
        expect.objectContaining({
          type: "thread.runtime-mode.set",
          threadId: thread.id,
          runtimeMode: "full-access",
        }),
        expect.objectContaining({ type: "message.dispatch", threadId: thread.id, text: "review" }),
      ]),
    );
    if (outcome === "newer pick") {
      expect(draftMode()).toBe("auto");
    } else {
      // The fake host's authoritative shell stays supervised, as after a remote downgrade.
      expect(draftMode() ?? null).toBeNull();
      await expect
        .element(page.getByRole("button", { name: /Permissions: .*Supervised/ }))
        .toBeVisible();
    }
  },
);

it("inspects recorded skill activity without sending the thread note or changing other tools", async () => {
  const normal = threadWithHistory("skill-activity", 1);
  using _environment = installFakeEnvironment([normal], {
    acceptCommands: true,
    qhContext: true,
    qhModeControl: true,
    qhSourceUsage: true,
  });
  const at = "2026-01-01T11:00:00Z";
  const parts = {
    system: 100,
    rules: 20,
    skills: 3,
    user: 220,
    assistant: 44,
    definitions: 10,
    calls: 12,
    results: 22,
    environment: 15,
  };
  const runId = normal.runs[0]!.id;
  const sample = {
    at,
    runId,
    kind: "usage",
    model: "test-model",
    used: 545,
    capacity: 1000,
    previous: null,
    input: 501,
    output: 44,
    cached: 100,
    parts,
    additions: parts,
    skills: ["examples"],
    reads: 1,
    steps: ["calls"],
    history: null,
    incomplete: false,
  };
  using _context = answerRpc(ORCHESTRATION_V2_WS_METHODS.getQhContext, () =>
    Effect.succeed({
      status: "ready",
      samples: [sample],
      sources: [
        { category: "skill", label: "examples", evidence: "read", last: at, count: 2 },
        { category: "md", label: "AGENTS.md", evidence: "included", last: at, count: 1 },
      ],
      total: 1,
      next: null,
      checkedAt: at,
      usage: [],
      marks: [{ runId, skill: "examples", at, evidence: "read" }],
    }),
  );
  using _instructions = answerRpc(ORCHESTRATION_V2_WS_METHODS.getQhInstructions, () => {
    const override = dispatchedCommands()
      .filter((c) => c.type === "thread.tool-overrides.set")
      .at(-1)?.toolOverrides;
    return Effect.succeed({
      inventory: [
        { category: "hook", label: "PreToolUse" },
        { category: "skill", label: "examples" },
      ],
      entries: [
        { category: "hook", source: "Codex", label: "PreToolUse", text: "command", clipped: false },
      ],
      skills: [
        {
          name: "examples",
          description: "Examples",
          providers: ["codex"],
          settingsEnabled: true,
          enabled: override?.skills?.examples ?? true,
        },
      ],
      overrides: override ?? { mcpServers: { memory: false }, skills: { existing: false } },
      providerId: "codex",
      busy: false,
      title: normal.title,
      providers: [{ id: "codex", driver: "codex", name: "Codex" }],
      partial: false,
    });
  });
  await page.viewport(1420, 920);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${normal.id}`);
  const el = (selector: string) => document.querySelector<HTMLElement>(selector);
  const click = async (selector: string) => {
    await vi.waitFor(() => expect(el(selector)).not.toBeNull());
    await userEvent.click(el(selector)!);
  };
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const note = () => document.querySelector<HTMLTextAreaElement>("[data-qh-inline-note-text]")!;
  const favorites = () => el("[data-qh-favorites-toggle]")!;
  await vi.waitFor(() => expect(note()).not.toBeNull());
  expect(el("[data-qh-run-target]")?.textContent).toContain("Render scenarios");
  const stage = el("[data-qh-chat-stage]")!;
  const list = el(".messages-timeline-scroll")!;
  const panel = el("[data-qh-floating]")!;
  await vi.waitFor(() => {
    const bounds = list.getBoundingClientRect();
    const outer = stage.getBoundingClientRect();
    expect(Math.abs(bounds.right - outer.right)).toBeLessThan(1.5);
    expect(bounds.right).toBeGreaterThan(panel.getBoundingClientRect().right + 12);
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth + 1);
    expect(document.elementsFromPoint(outer.right - 5, bounds.top + bounds.height / 2)).toContain(
      list,
    );
  });
  expect(el("[data-qh-stage-version]")?.querySelector("[data-ql-build-stamp]")).not.toBeNull();
  expect(favorites().getAttribute("aria-expanded")).toBe("false");
  expect(el("[data-qh-model-rows]")?.hidden).toBe(true);
  await userEvent.click(note());
  await insertText("Private local checklist");
  await userEvent.keyboard("{Enter}");
  await insertText("Second line");
  expect(note().value).toContain("Private local checklist\nSecond line");
  await expect.element(page.getByTestId("composer-editor")).not.toHaveTextContent("Private local");
  await userEvent.click(favorites());
  expect(favorites().getAttribute("aria-expanded")).toBe("true");
  expect(el("[data-qh-model-rows]")?.hidden).toBe(false);
  await userEvent.click(favorites());
  expect(note().value).toContain("Second line");
  await click("[data-qh-note]");
  await vi.waitFor(() => expect(document.activeElement).toBe(el("[data-qh-note-text]")));
  await userEvent.keyboard("{Control>}{End}{/Control}{Enter}");
  await insertText("Another item\n".repeat(10));
  await click("[data-qh-note-shrink]");
  await vi.waitFor(() => expect(el("[data-qh-note-text]")).toBeNull());
  expect(note().value).toContain("Another item");
  expect(note().scrollHeight).toBeGreaterThan(note().clientHeight);
  expect(note().scrollTop).toBe(0);
  await click("[data-qh-note]");
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLTextAreaElement>("[data-qh-note-text]")?.value).toContain(
      "Private local checklist",
    ),
  );
  await userEvent.keyboard("{Escape}");
  await click("[data-qh-mode-switch]");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        qhMode: false,
        threadId: normal.id,
      }),
    ),
  );
  await click("[data-qh-sources-toggle]");
  await vi.waitFor(() => expect(el("[data-qh-observed=skill]")?.textContent).toContain("examples"));
  expect(el("[data-qh-observed=md]")?.textContent).toContain("AGENTS.md");
  expect(el("[data-qh-unconfirmed]")?.textContent).toContain("Hooks");
  expect(el("[data-qh-inventory]")?.textContent).toContain("PreToolUse");
  expect(el("[data-qh-inventory]")?.textContent).not.toContain("examples");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(el("[data-qh-sources]")).toBeNull());
  await click("[data-qh-context-meter]");
  await vi.waitFor(() => expect(el("[data-qh-context-step]")?.textContent).toContain("test-model"));
  await click('[data-qh-stat="parts"]');
  await click('[data-qh-stat="usage"]');
  await vi.waitFor(() => expect(el("[data-qh-meter-ledger]")).not.toBeNull());
  await click("[data-qh-context-toggle]");
  await vi.waitFor(() => expect(el("[data-qh-context-aside]")).toBeNull());
  await click("[data-qh-skill-used]");
  await click('[data-qh-skill="examples"] button');
  await vi.waitFor(() =>
    expect(dispatchedCommands().find((c) => c.type === "thread.tool-overrides.set")).toMatchObject({
      threadId: normal.id,
      toolOverrides: {
        mcpServers: { memory: false },
        skills: { existing: false, examples: false },
      },
    }),
  );
  await click('[data-qh-source="hook"]');
  await vi.waitFor(() => expect(el("[data-qh-inspect]")?.textContent).toContain("PreToolUse"));
  await userEvent.keyboard("{Escape}");
  expect(
    dispatchedCommands().every((c) => !JSON.stringify(c).includes("Private local checklist")),
  ).toBe(true);
});

it("asks before appending a durable project rule and keeps edits separate from the composer", async () => {
  const normal = threadWithHistory("rule", 1);
  using _environment = installFakeEnvironment([normal], {
    acceptCommands: true,
    qhGuideReview: true,
  });
  const writes: string[] = [];
  let previews = 0;
  using _guide = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.reviewQhGuide,
    (input: { text: string; expectedRevision?: string }) => {
      const base = { exists: true, path: "D:\\Work\\Team\\项目.md", revision: "v" + previews };
      if (input.expectedRevision === undefined) {
        previews++;
        return Effect.succeed({ ...base, revision: "v" + previews, status: "preview" as const });
      }
      writes.push(input.text);
      return Effect.succeed({
        ...base,
        status: writes.length === 1 ? ("changed" as const) : ("saved" as const),
      });
    },
  );
  await page.viewport(1480, 960);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${normal.id}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const rule = "以后这个项目的周报都按日期命名。";
  const revised = "周报统一按日期和标题命名。";
  const card = () => document.querySelector<HTMLElement>("[data-qh-guide-prompt]");
  await editor.click();
  await insertText(rule);
  expect(previews).toBe(0);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(card()).not.toBeNull(), { timeout: 4200 });
  expect(previews).toBe(1);
  expect(writes).toHaveLength(0);
  await editor.click();
  await insertText("Still writing");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Proposed preference" });
  await expect.element(field).toHaveValue(rule);
  await field.fill(revised);
  expect(writes).toHaveLength(0);
  await expect.element(editor).toHaveTextContent("Still writing");
  const apply = page.getByRole("button", { name: "Append to 项目.md", exact: true });
  await apply.click();
  await expect.element(page.getByRole("button", { name: "Review again" })).toBeVisible();
  expect(writes).toEqual([revised]);
  await page.getByRole("button", { name: "Review again" }).click();
  await expect.element(field).toHaveValue(revised);
  await apply.click();
  await vi.waitFor(() => expect(card()).toBeNull());
  expect(writes).toEqual([revised, revised]);
  expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toHaveLength(1);
  await expect.element(editor).toHaveTextContent("Still writing");
});

it.each(["default", "queue", "steer"] as const)(
  "dispatches a running follow-up exactly once via %s",
  async (mode) => {
    const history = threadWithHistory("dispatch-" + mode, 1);
    const thread = {
      ...history,
      runs: [{ ...history.runs[0]!, status: "running" as const, completedAt: null }],
    };
    using _environment = installFakeEnvironment([thread], { acceptCommands: true });
    await page.viewport(1380, 880);
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await userEvent.click(editor);
    await insertText("Send exactly once");
    const button = page.getByRole("button", { name: "Steer message", exact: true });
    await expect.element(button).toBeEnabled();
    if (mode === "default") {
      await button.click();
    } else {
      await userEvent.click(button, { button: "right" });
      const item = page.getByRole("menuitem", {
        name: mode === "queue" ? "Queue after this turn" : "Steer now",
        exact: true,
      });
      await expect.element(item).toBeVisible();
      expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
      await userEvent.keyboard("{Escape}");
      await expect.element(item).not.toBeInTheDocument();
      await expect.element(editor).toHaveTextContent("Send exactly once");
      await userEvent.click(button, { button: "right" });
      await item.click();
    }
    await vi.waitFor(() =>
      expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toEqual([
        expect.objectContaining({
          text: "Send exactly once",
          ...(mode === "queue"
            ? { dispatchMode: { type: "queue_after_active" } }
            : { deliveryIntent: "steer" }),
        }),
      ]),
    );
    expect(
      dispatchedCommands().some((c) => c.type === "run.interrupt" || c.type === "thread.stop"),
    ).toBe(false);
  },
);

it.each([false, true])(
  "Windows QH composer keeps Ctrl+Enter and IME local and sends Shift+Enter in place (running %s)",
  async (running) => {
    await using _viewport = await desktopViewport();
    const history = threadWithHistory("qh-windows-keys", 1);
    const thread = running
      ? {
          ...history,
          runs: [{ ...history.runs[0]!, status: "running" as const, completedAt: null }],
        }
      : history;
    using _environment = installFakeEnvironment([thread], { acceptCommands: true });
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      followUpBehavior: "steer",
    });
    const editor = page.getByTestId("composer-editor");
    await editor.click();
    const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
    const sent = () =>
      dispatchedCommands().filter((command) => command.type === "message.dispatch");
    const win = () =>
      stubGlobal("desktopBridge", {
        getClientPlatform: () => "win32",
        getLocalEnvironmentEnabled: () => true,
        getLocalEnvironmentBootstraps: () => [],
        getWindowZoomFactor: () => 1,
      });
    await userEvent.keyboard("first");
    {
      using _bridge = win();
      editor.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          shiftKey: true,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(sent()).toHaveLength(0);
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
    }
    await userEvent.keyboard("second");
    await vi.waitFor(() => expect(readComposerDraftPrompt(ref)).toBe("first\nsecond"));
    expect(sent()).toHaveLength(0);
    {
      using _bridge = win();
      await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    }
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({
      threadId: thread.id,
      text: "first\nsecond",
      dispatchMode: { type: running ? "queue_after_active" : "start_immediately" },
    });
    expect(sent()[0]?.deliveryIntent).not.toBe("steer");
  },
);

it("Windows QH Ctrl+Enter does not steer an existing queued run from an empty editor", async () => {
  await using _viewport = await desktopViewport();
  const history = threadWithHistory("qh-ctrl-empty", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const queued = {
    ...run,
    id: RunId.make("queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("queued-user"),
    status: "queued" as const,
    startedAt: null,
  };
  const thread = { ...history, runs: [run, queued] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await expect.element(page.getByLabelText("Edit queued message")).toBeVisible();
  const commandsBefore = dispatchedCommands().map((command) => command.type);
  {
    using _bridge = stubGlobal("desktopBridge", {
      getClientPlatform: () => "win32",
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getWindowZoomFactor: () => 1,
    });
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
  }
  await userEvent.keyboard("Draft");
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, thread.id))).toBe("\nDraft"),
  );
  expect(dispatchedCommands().map((command) => command.type)).toEqual(commandsBefore);
  await expect.element(page.getByLabelText("Edit queued message")).toBeVisible();
});

it("leaves permissions staged when steering the current turn without stopping it", async () => {
  const history = threadWithHistory("permissions-steer", 1);
  const runningRun = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [runningRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    followUpBehavior: "steer",
  });
  await page.getByRole("button", { name: "Permissions: Next turn · Full access" }).click();
  await expect.element(page.getByText(/Changes apply when you send a new turn/)).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Supervised" }).click();
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("continue{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "message.dispatch", deliveryIntent: "steer" }),
    ),
  );
  expect(
    dispatchedCommands().some(
      (c) =>
        c.type === "thread.runtime-mode.set" ||
        c.type === "thread.stop" ||
        c.type === "run.interrupt",
    ),
  ).toBe(false);
  await expect
    .element(page.getByRole("button", { name: "Permissions: Next turn · Supervised" }))
    .toBeVisible();
});

it("a send leaves a queued message alone that was opened for an edit before it ended", async () => {
  const history = threadWithHistory("rejected-send-edit", 1);
  const queuedRun = {
    ...history.runs[0]!,
    id: RunId.make("queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("queued-user"),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  const thread = { ...history, runs: [...history.runs, queuedRun] };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt");
  // The send waits for this image, so it clears its draft after the edit opened.
  const image = { id: "image", name: "shot.png", file: new File([PNG], "shot.png"), hidden: false };
  const draftKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  addPreparingComposerImages(draftKey, [image]);
  await userEvent.keyboard("{Enter}");
  await userEvent.click(page.getByLabelText("Edit queued message"));
  // The placeholder of a queued run whose message is not loaded.
  await expect.element(editor).toHaveTextContent("Queued message");
  removePreparingComposerImages(draftKey, new Set([image.id]));
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );

  await rejectPendingCommand("The message was refused.");
  await expect.element(page.getByText("The message was refused.")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "queued-run.edit", text: "Queued message" }),
    ),
  );
});

it("Enter on an empty prompt resumes an interrupted thread", async () => {
  const history = threadWithHistory("interrupted", 1);
  const interruptedRun = { ...history.runs[0]!, status: "interrupted" as const };
  const thread = { ...history, runs: [interruptedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Resume thread" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ manualContinuationOfRunId: interruptedRun.id }),
    ),
  );
});

it("Escape in the empty composer shows Stop as Stopping, like a click", async () => {
  const history = threadWithHistory("stopping", 1);
  const runningRun = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [runningRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: expect.stringMatching(/^(thread\.stop|run\.interrupt)$/) }),
    ),
  );
  // The accepted interrupt's events never arrive, so the run stays active, as it does while
  // the provider is still stopping.
  await expect
    .element(page.getByRole("button", { name: "Stopping" }), { timeout: 2_000 })
    .toBeDisabled();
});

it("/side sends the draft's attachments and context, and keeps them when it does not start", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("side-attachments", 1);
  let holdFork = false;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => holdFork && command.type === "thread.fork",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  const image = page.getByRole("img", { name: "shot.png" });
  const sendImageToSideChat = async () => {
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(image).toBeVisible();
    await insertText("/side what is this?");
    await userEvent.keyboard("{Enter}");
    await expect.element(image).not.toBeInTheDocument();
  };
  // The tab opens once the start finished; until then `/side` refuses another side chat.
  const sideChatTabs = page.getByRole("button", { name: "Side chat", exact: true });
  const sentMessage = async (fields: Record<string, unknown>, openTabs: number) => {
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({ type: "message.dispatch", ...fields }),
      ),
    );
    await expect.element(sideChatTabs).toHaveLength(openTabs);
  };

  await sendImageToSideChat();
  await sentMessage(
    {
      text: "what is this?",
      attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
      context: {
        version: 1,
        records: [expect.objectContaining({ kind: "image", attachmentId: "upload-1" })],
      },
    },
    1,
  );

  // A reply alone is enough to send.
  await page.getByRole("button", { name: "Reply to this response" }).first().click();
  await userEvent.click(editor);
  await insertText("/side ");
  await userEvent.keyboard("{Enter}");
  await sentMessage(
    {
      context: expect.objectContaining({
        records: [expect.objectContaining({ kind: "response" })],
      }),
    },
    2,
  );

  // A failed start puts the message back after the draft typed meanwhile.
  holdFork = true;
  await sendImageToSideChat();
  await insertText("next draft");
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((command) => command.type === "thread.fork")).toHaveLength(
      3,
    ),
  );
  await rejectPendingCommand("Side chats are paused.");
  await expect.element(image).toBeVisible();
  await vi.waitFor(() =>
    expect((editor.element() as HTMLElement).innerText.split("\n").filter(Boolean)).toEqual([
      "next draft",
      "/side what is this?",
    ]),
  );
});

it("/fork from the command menu leaves a draft with an image alone, as sending /fork does", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("fork-attachments", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await insertText("/fork");
  await userEvent.click(page.getByText("/fork", { exact: true }).last());

  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type === "thread.fork"), {
      timeout: 1_000,
    })
    .toHaveLength(0);
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
});

it("/side in a thread pop-out starts nothing and keeps the draft", async () => {
  const thread = threadWithHistory("side-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const prompt = "/side what is this?";
  useComposerDraftStore.getState().setPrompt(threadRef, prompt);

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const send = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);
    return button!;
  });
  send.click();

  // The text once went to the thread as an ordinary message.
  await vi.waitFor(() =>
    expect(`${document.body.textContent}${popout.body.textContent}`).toContain(
      "Side chat not started",
    ),
  );
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  expect(readComposerDraftPrompt(threadRef)).toBe(prompt);
});

it("returns focus to the pop-out composer when one of its menus closes", async () => {
  await using _viewport = await desktopViewport();
  const thread = threadWithHistory("menu-focus-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popoutWindow = threadPopoutWindow(threadRef)!;
  const popout = popoutWindow.document;
  const trigger = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[aria-label="GPT-5.4"]');
    expect(button).not.toBeNull();
    return button!;
  });
  // The main window keeps focus on its own field while the user works in the pop-out.
  const mainInput = document.body.appendChild(document.createElement("input"));
  using _mainInput = { [Symbol.dispose]: () => mainInput.remove() };
  mainInput.focus();

  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
  await act(async () => {
    popout.activeElement?.dispatchEvent(
      new PopoutKeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  await vi.waitFor(() =>
    expect(popout.activeElement?.getAttribute("contenteditable")).toBe("true"),
  );
});

it("copies selected Markdown and user context chips in a thread pop-out", async () => {
  const baseThread = threadWithHistory("copy-popout", 1);
  const messageContext = buildMessageContext({
    terminalContexts: [
      {
        id: "term-popout-1",
        threadId: baseThread.id,
        createdAt: "2026-01-01T00:00:00.000Z",
        terminalId: "default",
        terminalLabel: "Terminal 1",
        lineStart: 1,
        lineEnd: 2,
        text: "echo popout-context-ok",
      },
    ],
    reviewComments: [],
    previewAnnotations: [],
  })!;
  const terminalRecord = messageContext.records[0]!;
  const userMessageText = `Check ${formatComposerContextReference(terminalRecord)} please`;
  const firstUserItem = baseThread.items[0]!;
  const thread = {
    ...baseThread,
    items: [
      firstUserItem.type === "user_message"
        ? { ...firstUserItem, text: userMessageText, context: messageContext }
        : firstUserItem,
      ...baseThread.items.slice(1),
    ],
  };
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const answer = `Answer 0 for ${thread.id}.`;
  await expect.element(page.getByText(answer)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const paragraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find((p) => p.textContent === answer);
    expect(match).toBeDefined();
    return match!;
  });
  const range = popout.createRange();
  range.selectNodeContents(paragraph);
  const selection = popout.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const clipboardData = new DataTransfer();
  paragraph.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));

  // The handler once read the main window's selection and left the copy to the browser.
  expect(clipboardData.getData("text/plain")).toBe(answer);

  // Context chips were dropped because the handler read the main window's empty selection.
  window.getSelection()?.removeAllRanges();
  const userParagraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find(
      (p) => p.textContent?.includes("Check") && p.textContent?.includes("please"),
    );
    expect(match).toBeDefined();
    return match!;
  });
  const userRange = popout.createRange();
  userRange.selectNodeContents(userParagraph);
  selection.removeAllRanges();
  selection.addRange(userRange);
  const userClipboardData = new DataTransfer();
  userParagraph.dispatchEvent(
    new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      clipboardData: userClipboardData,
    }),
  );

  expect(userClipboardData.getData("text/plain")).toBe(userMessageText);
  // Chips are buttons, which the rich text copy drops as controls.
  const pasted = new DOMParser().parseFromString(
    userClipboardData.getData("text/html"),
    "text/html",
  );
  expect(pasted.body.textContent).toBe(`Check ${terminalRecord.label} please`);
  expect(pasted.querySelector("button, svg")).toBeNull();
  expect(
    decodeComposerContextFragment(userClipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME))
      ?.records,
  ).toEqual([terminalRecord]);
});

it("accepts a suggested prompt when clicking the Tab hint", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-desktop-suggestion", 1);
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId: thread.runs[0]!.id, text: "Run the checks" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  await page.viewport(1280, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Run the checks");
});

it("shows and accepts a suggested prompt on touch-only iPad and collapsed phone composers", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-touch-suggestion", 1);
  const runId = thread.runs[0]!.id;
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId, text: "Check the touch composer tests" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const realMatchMedia = window.matchMedia.bind(window);
  using _touchOnly = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    if (query === "(any-pointer: fine)" || query === "(pointer: coarse)") {
      return {
        matches: query === "(pointer: coarse)",
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return realMatchMedia(query);
  });
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  // Collapsed phone composer surfaces the suggestion before expanding.
  await expect
    .element(page.getByRole("button", { name: "Expand composer" }))
    .toHaveTextContent("Check the touch composer tests");
  await page.getByRole("button", { name: "Expand composer" }).click();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await vi.waitFor(() => expect(editor.element().textContent).toBe(""));

  // At iPad width with no fine pointer, the expanded composer shows and accepts the suggestion.
  await page.viewport(820, 1180);
  await expect.element(page.getByText(/Check the touch composer tests/)).toBeVisible();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
});

it("pastes oversized local files as path chips in full access and keeps the limit error otherwise", async () => {
  const thread = threadWithHistory("oversized-local-paste", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  await insertText("extract this OLD please");
  await userEvent.keyboard(
    "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
  );

  const archive = new File(["x"], "Fight Night Round 3 (USA).7z", {
    type: "application/x-7z-compressed",
  });
  Object.defineProperty(archive, "size", { value: 51 * 1024 * 1024 });
  const dispatchFilePaste = (files: File[]) => {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        types: ["Files", "text/plain"],
        files,
        items: files.map((file) => ({
          kind: "file",
          type: file.type,
          getAsFile: () => file,
          webkitGetAsEntry: () => ({ isDirectory: false }),
        })),
        getData: (format: string) =>
          format === "text/plain" ? files.map((file) => file.name).join("\n") : "",
      },
    });
    editor.element().dispatchEvent(event);
  };

  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }

  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "extract this [Fight Night Round 3 (USA).7z](/tmp/Fight%20Night%20Round%203%20%28USA%29.7z) please",
      }),
    ),
  );

  // Mixed ordinary-file + oversized local paste mid-prompt keeps both chips together at the caret.
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await userEvent.click(editor);
  await insertText("check this please");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  const note = new File(["hello"], "note.txt", { type: "text/plain" });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([note, archive]);
    });
  }
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(threadRef)).toMatch(
      /^check this \[note\.txt\]\(t3-context:\/\/v1\/file\/[^)]+\) \[Fight Night Round 3 \(USA\)\.7z\]\(\/tmp\/Fight%20Night%20Round%203%20%28USA%29\.7z\) please$/,
    ),
  );
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
  });

  // On a WSL local backend, Windows paths convert before insertion.
  {
    const toLocalBackendPath = vi.fn(async (_backendId: string, windowsPath: string) =>
      windowsPath.replace(/^C:\\Users\\test\\/, "/mnt/c/Users/test/").replaceAll("\\", "/"),
    );
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [{ id: "primary", runningDistro: "Ubuntu" }],
      getPathForFile: (file: File) => `C:\\Users\\test\\${file.name}`,
      toLocalBackendPath,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
    expect(toLocalBackendPath).toHaveBeenCalledWith(
      "primary",
      "C:\\Users\\test\\Fight Night Round 3 (USA).7z",
    );
    await expect
      .element(
        page.getByRole("button", {
          name: "Preview /mnt/c/Users/test/Fight Night Round 3 (USA).7z",
        }),
      )
      .toBeVisible();
  }

  // Outside full access, the same local file still hits the attachment size limit error.
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
    useComposerDraftStore.getState().setRuntimeMode(threadRef, "approval-required");
  });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }
  await expect.element(page.getByText(/exceeds the .* attachment limit\./)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .not.toBeInTheDocument();
});

it("opening the right panel keeps the chat on screen", async () => {
  const thread = threadWithHistory("thread-panel", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  act(() => useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "diff"));

  // The chat once rendered forever here, and the app's error screen replaced both.
  await vi.waitFor(() =>
    expect(document.querySelector("[data-active-tab='true']")).toHaveTextContent("Diff"),
  );
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
});

it("leaves a deleted thread's link when the environment has no other threads", async () => {
  const deleted = { ...threadWithHistory("thread-deleted", 1), deleted: true as const };
  using _environment = installFakeEnvironment([deleted]);
  await page.viewport(1400, 900);
  const deletedPath = `/${ENVIRONMENT_ID}/${deleted.id}`;
  const leftDeletedThread = Promise.withResolvers<string>();
  await using _app = await openApp(deletedPath, ({ history }) => {
    const unsubscribe = history.subscribe(() => {
      if (history.location.pathname === deletedPath) return;
      unsubscribe();
      leftDeletedThread.resolve(history.location.pathname);
    });
  });

  expect(await leftDeletedThread.promise).toBe("/");
});

it("a delegated thread names its source by the environment's current name in both places", async () => {
  // The source was renamed after it delegated, and this client is connected to it.
  const delegated = {
    ...threadWithHistory("thread-delegated", 1),
    linkOrigin: { sessionId: "session-source", label: "T3 Code · old-name", access: "full-access" },
    delegatedFrom: {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("parent"),
      title: "Parent",
    },
  } as const;
  using _environment = installFakeEnvironment([delegated]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${delegated.id}`);

  await expect.element(page.getByText("Subagent of")).toBeVisible();
  await expect
    .element(page.getByText(/^From /), { timeout: 5_000 })
    .toHaveTextContent("From Render scenarios");
});

it.each([
  ["its file finishes uploading", true],
  ["the thread's earlier command is answered", false],
])("a sent message keeps its prompt in the saved draft until %s", async (_until, hasFile) => {
  const thread = threadWithHistory(hasFile ? "thread-56383" : "thread-behind-command", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.visit",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // The upload never finishes, as on a slow link when the page reloads.
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => {});
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  if (hasFile) {
    const input = document.querySelector<HTMLInputElement>(
      'form[data-chat-composer-form] input[type="file"]',
    );
    const files = new DataTransfer();
    files.items.add(new File(["step 1 took 9s\n"], "build.log", { type: "text/plain" }));
    input!.files = files.files;
    input!.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.element(page.getByText("build.log").first()).toBeVisible();
    await userEvent.click(editor);
  }
  await insertText("Summarise the slowest steps");
  await userEvent.keyboard("{Enter}");
  // The composer is empty again; a reload must still bring back the unsent prompt.
  await vi.waitFor(() => expect(readComposerDraftPrompt(threadRef)).toBe(""));
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  expect(readComposerDraftPrompt(threadRef)).toContain("Summarise the slowest steps");
});

it("recovers a saved voice recording from IndexedDB when reloaded mid-upload", async () => {
  const thread = threadWithHistory("thread-voice-reload", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const recording = new File([new Uint8Array(32_044)], "recording-1700000000000.wav", {
    type: "audio/wav",
  });
  saveVoiceRecording(recording);
  using _cleanup = { [Symbol.dispose]: () => forgetVoiceRecording(recording.name) };
  await vi.waitFor(async () =>
    expect(
      await readVoiceRecording({ name: recording.name, sizeBytes: recording.size }),
    ).not.toBeNull(),
  );

  useComposerDraftStore.getState().addFiles(threadRef, [
    {
      type: "file",
      id: "voice-reload-1",
      name: recording.name,
      mimeType: "audio/wav",
      sizeBytes: recording.size,
      file: recording,
    },
  ]);
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  const hydrated = useComposerDraftStore.getState().getComposerDraft(threadRef)?.files[0];
  expect(hydrated && composerFileNeedsReattach(hydrated)).toBe(true);

  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  await vi.waitFor(() => {
    const recovered = useComposerDraftStore.getState().getComposerDraft(threadRef)?.files[0];
    expect(recovered?.file).toBeInstanceOf(File);
    expect(recovered?.uploadedAttachmentId).toBe("upload-1");
  });
  await expect.element(page.getByText("Attach again")).not.toBeInTheDocument();
});

// regression: #57058 clicking the open thread's sidebar row again left focus on the row
it("clicking the open thread's sidebar row again keeps the composer ready to type", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("refocus-alpha", 1);
  const beta = threadWithHistory("refocus-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  await expect.element(betaRow).toBeVisible();

  await userEvent.click(betaRow);
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain(beta.id));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
});

it("F2 right after clicking the open thread's sidebar row still starts its rename", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("rename-alpha", 1);
  const beta = threadWithHistory("rename-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${beta.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
  const focusedKeys: string[] = [];
  const recordKey = (event: Event) => {
    if (event instanceof KeyboardEvent) focusedKeys.push(event.key);
  };
  editor.element().addEventListener("keydown", recordKey);
  await userEvent.keyboard("{F2}");
  editor.element().removeEventListener("keydown", recordKey);
  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${betaKey}"] input`)).toHaveFocus(),
  );
  // The focused surface (a terminal, when one has focus) must not also receive the F2.
  expect(focusedKeys).toEqual([]);
});

function pendingReplyThread(kind: "command" | "user_input") {
  const seed = threadWithHistory(kind + "-fields", 1);
  const requestId = RuntimeRequestId.make(kind + "-request");
  const nodeId = NodeId.make("question-node");
  const when = seed.items[0]!.updatedAt;
  const thread: FakeThread = {
    ...seed,
    runtimeRequests: [
      {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind,
        status: "pending",
        responseCapability:
          kind === "command"
            ? {
                type: "live",
                providerSessionId: ProviderSessionId.make("feedback-session"),
                supportsFeedback: true,
              }
            : { type: "message" },
        createdAt: when,
        resolvedAt: null,
      },
    ],
    items: [
      ...seed.items,
      {
        id: TurnItemId.make("question-item"),
        threadId: seed.id,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: seed.items.length,
        status: "completed",
        title: null,
        startedAt: when,
        completedAt: when,
        updatedAt: when,
        requestId,
        ...(kind === "command"
          ? { type: "approval_request" as const, requestKind: kind, prompt: "Run compiler?" }
          : {
              type: "user_input_request" as const,
              questions: [
                {
                  id: "scope",
                  header: "Scope",
                  question: "Where should I start?",
                  options: [{ label: "Project", description: "All modules" }],
                  multiSelect: false,
                },
                {
                  id: "notes",
                  header: "Notes",
                  question: "Any additional instructions?",
                  options: [],
                  multiSelect: false,
                },
              ],
            }),
      },
    ],
  };
  return { thread, requestId };
}

it("keeps each answer independent from the editable message and copies its text only on request", async () => {
  const { thread, requestId } = pendingReplyThread("user_input");
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  const target = { environmentId: ENVIRONMENT_ID, threadId: thread.id };
  const draft = () => useComposerDraftStore.getState().getComposerDraft(target)?.prompt;
  useComposerDraftStore.getState().setPrompt(target, "Keep this");
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  const message = page.getByTestId("pending-message-draft");
  await expect.element(message).toHaveTextContent("Keep this");
  expect(editor.element().textContent).toBe("");
  expect(
    editor.element().closest("[data-qh-question-reply]")?.getAttribute("data-qh-question-reply"),
  ).toBe("scope");
  expect(message.element().closest("form")).toBeNull();
  await userEvent.click(editor);
  await userEvent.keyboard("first");
  await userEvent.click(message);
  await userEvent.keyboard("{End} draft");
  await vi.waitFor(() => expect(draft()).toBe("Keep this draft"));
  await expect.element(editor).toHaveTextContent("first");
  await page.getByRole("button", { name: /Project.*All modules/ }).click();
  await page.getByRole("button", { name: "Restore typed answer" }).click();
  await expect.element(editor).toHaveTextContent("first");
  await page.getByRole("button", { name: /^Next/ }).first().click();
  await expect.element(page.getByText("Any additional instructions?")).toBeVisible();
  expect(editor.element().textContent).toBe("");
  await userEvent.click(editor);
  await userEvent.keyboard("second");
  await page.getByRole("button", { name: "Include draft" }).click();
  await vi.waitFor(() => expect(editor.element().textContent).toContain("Keep this draft"));
  await expect
    .element(page.getByRole("button", { name: /^Previous(?: question)?$/ }).first())
    .toBeVisible();
  await page
    .getByRole("button", { name: /^Previous(?: question)?$/ })
    .first()
    .click();
  await expect.element(editor).toHaveTextContent("first");
  await page.getByRole("button", { name: /^Next/ }).first().click();
  await vi.waitFor(() => expect(editor.element().textContent).toContain("Keep this draft"));
  expect(draft()).toBe("Keep this draft");
  expect(
    dispatchedCommands().some(
      (c) => c.type === "runtime-request.respond" || c.type === "message.dispatch",
    ),
  ).toBe(false);
  await page
    .getByRole("button", { name: /^Submit/ })
    .first()
    .click();
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((c) => c.type === "runtime-request.respond")).toEqual([
      expect.objectContaining({
        requestId,
        answers: { scope: "first", notes: "second\nKeep this draft" },
      }),
    ]),
  );
  expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
  expect(draft()).toBe("Keep this draft");
});

it("keeps approval input in its own card, including when pressing Enter in the message draft", async () => {
  const { thread, requestId } = pendingReplyThread("command");
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  const target = { environmentId: ENVIRONMENT_ID, threadId: thread.id };
  const draft = () => useComposerDraftStore.getState().getComposerDraft(target)?.prompt;
  useComposerDraftStore.getState().setPrompt(target, "Keep this");
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const field = page.getByRole("textbox", { name: "Approval feedback" });
  await expect.element(field).toBeVisible();
  await field.fill("Please narrow the scope");
  await page.getByRole("button", { name: "Permissions: Next turn · Full access" }).click();
  await page.getByRole("menuitemradio", { name: "Supervised" }).click();
  await expect
    .element(page.getByRole("button", { name: "Permissions: Next turn · Supervised" }))
    .toBeVisible();
  expect(dispatchedCommands().some((c) => c.type === "thread.runtime-mode.set")).toBe(false);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Keep this");
  await userEvent.click(editor);
  await userEvent.keyboard("{End}{Enter}");
  await expect.element(field).toHaveValue("Please narrow the scope");
  expect(
    dispatchedCommands().some(
      (c) => c.type === "runtime-request.respond" || c.type === "message.dispatch",
    ),
  ).toBe(false);
  await page.getByRole("button", { name: "Decline with feedback" }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((c) => c.type === "runtime-request.respond")).toEqual([
      expect.objectContaining({
        requestId,
        decision: "decline",
        feedback: "Please narrow the scope",
      }),
    ]),
  );
  expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
  expect(draft()?.trim()).toBe("Keep this");
});

it("a confirmed sidebar rename shows the new title while the server is saving it", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("rename-pending", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.metadata.update",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const threadKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const row = await vi.waitFor(() => {
    const element = document.querySelector<HTMLElement>(
      `[role="button"][data-sidebar-row="${threadKey}"]`,
    );
    expect(element).not.toBeNull();
    return element!;
  });
  await userEvent.click(page.elementLocator(row));
  await userEvent.keyboard("{F2}");
  const input = await vi.waitFor(() => {
    const element = document.querySelector<HTMLInputElement>(
      `[data-sidebar-row="${threadKey}"] input`,
    );
    expect(element).toHaveFocus();
    return element!;
  });
  await userEvent.fill(page.elementLocator(input), "Deployment tasks");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("thread.metadata.update"),
  );

  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${threadKey}"] input`)).toBeNull(),
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).toContain(
    "Deployment tasks",
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).not.toContain(
    thread.title,
  );
});

it("/fork in an embedded side chat forks from its last completed response", async () => {
  await page.viewport(1400, 900);
  const parent = threadWithHistory("parent-fork", 1);
  const sideChat = { ...threadWithHistory("side-fork", 1), sideChatOf: parent.id };
  const parentRef = scopeThreadRef(ENVIRONMENT_ID, parent.id);
  const sideChatRef = scopeThreadRef(ENVIRONMENT_ID, sideChat.id);
  using _environment = installFakeEnvironment([parent, sideChat], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${parent.id}`);
  await expect.element(page.getByText(`Answer 0 for ${parent.id}.`)).toBeVisible();
  act(() => useRightPanelStore.getState().openThread(parentRef, sideChat.id));
  await expect.element(page.getByText(`Answer 0 for ${sideChat.id}.`)).toBeVisible();

  const sideEditor = page.getByTestId("side-thread-pane").getByTestId("composer-editor");
  await userEvent.click(sideEditor);
  await insertText("/fork");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    expect(
      dispatchedCommands().find((command) => command.type === "thread.fork"),
      "side chat /fork dispatches thread.fork",
    ).toEqual(
      expect.objectContaining({
        sourceThreadId: sideChat.id,
        sourcePoint: { type: "run", runId: sideChat.runs[0]!.id },
      }),
    );
  });
  await expect
    .element(page.getByRole("textbox", { name: `Message ${sideChat.title} fork`, exact: true }))
    .toBeVisible();
  expect(readComposerDraftPrompt(sideChatRef)).toBe("");
});

it("a model picked for an existing thread reaches the server before any message is sent", async () => {
  await using _viewport = await desktopViewport();
  const stored = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const thread = { ...threadWithHistory("thread-model-pick", 1), modelSelection: stored };
  const aliasThread = {
    ...threadWithHistory("thread-model-alias", 1),
    modelSelection: { ...stored, model: "gpt-5-codex" },
  };
  using _environment = installFakeEnvironment([thread, aliasThread], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Answer 0 for thread-model-pick.")).toBeVisible();

  const modelSets = () =>
    dispatchedCommands().filter((command) => command.type === "thread.model-selection.set");

  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.5/ }).click();
  await vi.waitFor(() =>
    expect(modelSets()).toEqual([
      expect.objectContaining({
        threadId: thread.id,
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
      }),
    ]),
  );

  // A thread stored under an alias keeps its options when its canonical model is picked.
  await userEvent.keyboard("{Escape}");
  await app.router.navigate({ href: `/${ENVIRONMENT_ID}/${aliasThread.id}` });
  await expect.element(page.getByText("Answer 0 for thread-model-alias.")).toBeVisible();
  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.4/ }).click();
  await vi.waitFor(() =>
    expect(modelSets().at(-1)).toEqual(
      expect.objectContaining({ threadId: aliasThread.id, modelSelection: stored }),
    ),
  );
});

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

/** A Claude thread whose 250k-token context went cold long ago, with its native thread kept for handoff. */
function coldClaudeThread(threadId = "thread-claude") {
  const thread = threadWithHistory(threadId, 3, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-claude"),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: "native-claude", strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it("sends a Codex follow-up on a cold Claude thread without compacting first", async () => {
  await using _viewport = await desktopViewport();
  const thread = coldClaudeThread();
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  const compactAndSend = page.getByRole("button", { name: "Compact and send" });
  await expect.element(compactAndSend).toBeVisible();

  await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
  // The picker lists only the active provider's models until you search.
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  await expect.element(compactAndSend).not.toBeInTheDocument();
  // Picking a model leaves the composer's settings menu open.
  await userEvent.keyboard("{Escape}");

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "keep going");
  await userEvent.keyboard("{Enter}");

  const messages = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch"
        ? [{ text: command.text, instanceId: command.modelSelection?.instanceId }]
        : [],
    );
  const sent = { text: "keep going", instanceId: CODEX_PROVIDER.instanceId };
  await vi.waitFor(() => expect(messages()).toContainEqual(sent));
  expect(messages()).toEqual([sent]);
});

async function openBootstrapThread(codex: Record<string, unknown>) {
  const thread = { ...threadWithHistory("thread-bootstrap", 0), title: "New thread" };
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([thread], { providers: [codex, CLAUDE_PROVIDER], acceptCommands: true }),
  );
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  return stack.move();
}

// `t3` in a folder makes one empty thread there on Codex, whether or not Codex is installed.
it("the empty thread the server made on Codex uses the agent that is set up", async () => {
  await using _viewport = await desktopViewport();
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "error",
    auth: { status: "unknown" },
    message: "Codex CLI (`codex`) is not installed or not on PATH.",
    setup: { canAuthenticate: true, canInstall: true },
  });

  const picker = page.getByRole("button", { name: "Claude Opus 4.6", exact: true });
  await expect.element(picker).toBeVisible();
  await expect.element(picker).toHaveAttribute("data-chat-provider-model-picker", "true");
  await expect
    .element(page.getByRole("button", { name: /Opus 4\.6/, pressed: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "GPT-5.4", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/Codex is not set up/)).not.toBeInTheDocument();

  // The first message goes to the agent the composer shows.
  const editor = page.getByTestId("composer-editor");
  // The send needs the project, which arrives with the shell snapshot.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("hello{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        modelSelection: expect.objectContaining({ instanceId: CLAUDE_PROVIDER.instanceId }),
      }),
    ),
  );
});

it("keeps Codex while it is still being checked", async () => {
  await using _viewport = await desktopViewport();
  // The first status before a check reads as not installed, but is not known yet.
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "warning",
    auth: { status: "unknown" },
  });

  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
});

it("folds large logs containing thread links in both focused and redirected pastes", async () => {
  const thread = threadWithHistory("paste-thread-link", 1);
  using _environment = installFakeEnvironment([thread]);
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  const log = "retrying build job\n".repeat(2_000);
  const pasteLog = (target: Element, environment: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      `see https://app.t3.codes/threads/${environment}/${thread.id}\n${log}`,
    );
    target.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  };
  pasteLog(editor.element(), ENVIRONMENT_ID);
  await expect.element(editor.getByText("pasted-text.txt")).toBeVisible();
  (editor.element() as HTMLElement).blur();
  pasteLog(document.body, "unavailable");
  await expect.element(editor.getByText("pasted-text-2.txt")).toBeVisible();
  expect(editor.element().textContent).not.toContain("retrying build job");
});

// ChatView calls this once per render, so its calls count the screen's renders.
vi.mock(import("~/components/ChatView.logic"), async (original) => {
  const logic = await original();
  return { ...logic, deriveTimelineWorking: vi.fn(logic.deriveTimelineWorking) };
});

it("a tool call's start and finish reach the timeline without rendering the chat screen", async () => {
  const history = threadWithHistory("tools", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  const command = (id: string, ordinal: number, status: "running" | "completed") =>
    pushThreadEvent({
      id: EventId.make(`event-${id}-${status}`),
      type: "turn-item.updated",
      threadId: thread.id,
      occurredAt: thread.items[0]!.updatedAt,
      payload: {
        ...thread.items[0]!,
        id: TurnItemId.make(id),
        ordinal,
        status,
        completedAt: status === "completed" ? thread.items[0]!.updatedAt : null,
        type: "command_execution",
        input: id === "warm-up" ? "pwd" : `ls ${id}`,
        output: "",
        exitCode: status === "completed" ? 0 : null,
      } as never,
    } as never);

  const delivered = () =>
    appAtomRegistry
      .get(
        environmentThreadDetails.quietVisibleTurnItemsAtom(
          scopeThreadRef(ENVIRONMENT_ID, thread.id),
        ),
      )
      .map((row) => [row.item.id, row.item.status]);
  // The first tool row releases what the open thread still holds; the count starts after it.
  command("warm-up", 2, "running");
  command("warm-up", 2, "completed");
  await vi.waitFor(() => expect(delivered()).toContainEqual(["warm-up", "completed"]));
  const renders = vi.mocked(deriveTimelineWorking);
  renders.mockClear();

  for (const [index, id] of ["first", "second"].entries()) {
    command(id, index + 3, "running");
    command(id, index + 3, "completed");
  }
  await vi.waitFor(() => expect(delivered()).toContainEqual(["second", "completed"]));
  await expect.element(page.getByText("Ran ls")).toBeVisible();
  expect(renders, "ChatView rendered for a tool status change").not.toHaveBeenCalled();
});

// regression: #65493
it("opening the sidebar sheet with its shortcut closes the composer model picker", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-65493", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(700, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const trigger = document.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
  if (!trigger) throw new Error("composer model picker trigger missing");
  await userEvent.click(trigger);
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toBeVisible();

  await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector('[data-mobile="true"][data-open]')).not.toBeNull(),
  );
  await expect.element(search).not.toBeInTheDocument();
});

it("keeps new model decisions for general and large tasks independent from the sidebar", async () => {
  const existing = threadWithHistory("routing-notice", 1);
  using _environment = installFakeEnvironment([existing], {
    qhTaskControls: true,
    settings: { modelRouting: { enabled: true } },
  });
  const saved: unknown[] = [];
  using _rpc = answerRpc(WS_METHODS.serverUpdateSettings, ({ patch }: { patch: unknown }) => {
    saved.push(patch);
    return Effect.succeed({
      modelRouting: {
        enabled: true,
        largeTask: [{ providerInstanceId: CODEX_PROVIDER.instanceId, model: "gpt-5.5" }],
      },
    });
  });
  const key = `qh.model-discovery.v1.${ENVIRONMENT_ID}`;
  const previous = window.localStorage.getItem(key);
  window.localStorage.setItem(
    key,
    JSON.stringify({
      accounts: [CODEX_PROVIDER.instanceId],
      known: [JSON.stringify([CODEX_PROVIDER.instanceId, "gpt-5.4"])],
      pending: [],
      checkedAt: 0,
    }),
  );
  try {
    await page.viewport(1280, 720);
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${existing.id}`);
    const alert = page.getByRole("button", {
      name: /New models .*general and large-task preferences/,
    });
    await expect.element(alert).toBeVisible();
    const notice = alert.element();
    expect(notice.scrollHeight).toBeLessThanOrEqual(notice.clientHeight + 1);
    await alert.click();
    const keep = page.getByRole("button", { name: "Keep current preference" });
    await expect.element(keep.nth(1)).toBeVisible();
    await keep.first().click();
    await vi.waitFor(() => expect(keep.elements()).toHaveLength(1));
    expect(saved).toHaveLength(0);
    await page.getByRole("button", { name: "Make first choice" }).click();
    await vi.waitFor(() =>
      expect(saved).toEqual([
        {
          modelRouting: {
            largeTask: [{ providerInstanceId: CODEX_PROVIDER.instanceId, model: "gpt-5.5" }],
          },
        },
      ]),
    );
  } finally {
    if (previous === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, previous);
  }
});
