import { requestedQhMode } from "./QhMode.ts";
import { qhTaskIntent, requestedTaskSwitch } from "./QhTaskIntent.ts";
import { qhTaskContext } from "./QhTaskContext.ts";
import { readLargeTaskSkill } from "./QhInstructions.ts";
import * as ServerSettings from "../serverSettings.ts";
import { assert, it } from "@effect/vitest";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import {
  makeMessage,
  makeThread,
  messageUpdatedEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import {
  approveLayoutCommands,
  layerTaskFoldersWithGit,
  type TaskFoldersTestState,
} from "../workspace/TaskFolders.testkit.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { ProjectionStoreV2, threadShellFromProjection } from "./ProjectionStore.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";
import * as ThreadLaunch from "./ThreadLaunchService.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";

const projectId = ProjectId.make("project:launch-test");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.1-codex",
} as const;

const codexAdapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId: modelSelection.instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("provider execution is disabled in launch tests"),
};

interface LaunchFixtureOptions {
  readonly workspaceRoot: string;
  readonly runSetup?: ProjectSetupScriptRunner.ProjectSetupScriptRunner["Service"]["runForThread"];
  readonly taskFolders?: Layer.Layer<TaskFolders.TaskFolders>;
  readonly generateBranchName?: TextGeneration.TextGeneration["Service"]["generateBranchName"];
  readonly serverSettings?: Parameters<typeof ServerSettings.layerTest>[0];
}

const makeLaunchFixture = (options: LaunchFixtureOptions) => {
  const project = {
    id: projectId,
    title: "Project",
    workspaceRoot: options.workspaceRoot,
    repositoryIdentity: null,
    faviconPath: null,
    defaultModelSelection: modelSelection,
    defaultThreadEnvMode: null,
    scripts: [],
    trackedFolders: [],
    pinnedAt: null,
    archivedAt: null,
    createdAt: "2026-06-20T00:00:00.000Z",
    updatedAt: "2026-06-20T00:00:00.000Z",
    deletedAt: null,
  } as const;

  const setupCalls: Array<ProjectSetupScriptRunner.ProjectSetupScriptRunnerInput> = [];
  const base = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-launch-test-",
    name: "thread-launch",
    baseDir: options.workspaceRoot,
    adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([codexAdapter]),
    ...(options.serverSettings === undefined ? {} : { settings: options.serverSettings }),
  });
  const overrides = Layer.mergeAll(
    Layer.effect(
      ProjectService.ProjectService,
      Effect.map(ProjectService.ProjectService, (service) =>
        ProjectService.ProjectService.of({
          ...service,
          getById: (id) => Effect.succeed(id === projectId ? Option.some(project) : Option.none()),
          getByWorkspaceRoot: () => Effect.succeedSome(project),
        }),
      ),
    ),
    Layer.succeed(
      ProjectSetupScriptRunner.ProjectSetupScriptRunner,
      ProjectSetupScriptRunner.ProjectSetupScriptRunner.of({
        runForThread: (input) => {
          setupCalls.push(input);
          return options.runSetup?.(input) ?? Effect.succeed({ status: "no-script" as const });
        },
      }),
    ),
    Layer.effect(
      TextGeneration.TextGeneration,
      Effect.map(TextGeneration.TextGeneration, (service) =>
        TextGeneration.TextGeneration.of({
          ...service,
          generateThreadTitle: () => Effect.succeed({ title: "Generated title" }),
          generateBranchName:
            options.generateBranchName ?? (() => Effect.succeed({ branch: "generated-branch" })),
        }),
      ),
    ),
    options.taskFolders ??
      layerTaskFoldersWithGit({
        workspaceRoot: options.workspaceRoot,
        trackedFolders: [],
        thread: null,
      }).pipe(Layer.orDie),
    Layer.effect(
      ManagedProjectFolders.ManagedProjectFolders,
      Effect.map(ManagedProjectFolders.ManagedProjectFolders, (service) =>
        ManagedProjectFolders.ManagedProjectFolders.of({
          ...service,
          scratchRoot: Effect.succeedNone,
          settledScratchRoot: Effect.succeedNone,
          isScratchProject: () => Effect.succeed(false),
          folderForThread: () => Effect.succeedNone,
          namedProjectsRoot: "/projects",
        }),
      ),
    ),
  ).pipe(Layer.provideMerge(base));
  const layerLaunch = Layer.fresh(ThreadLaunch.layer).pipe(Layer.provideMerge(overrides));
  return {
    setupCalls,
    layer: Layer.merge(layerLaunch, EffectOutbox.layer.pipe(Layer.provide(overrides))),
  };
};

const makeGitRepo = Effect.fn("launchTest.makeGitRepo")(function* (prefix: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const tmp = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix }));
  const repo = path.join(tmp, "repo");
  yield* fs.makeDirectory(repo);
  for (const args of [
    ["init", "-b", "main"],
    ["config", "user.email", "launch@example.test"],
    ["config", "user.name", "Launch"],
    ["commit", "--allow-empty", "-m", "initial"],
  ]) {
    yield* git.execute({ operation: "launch-test", cwd: repo, args });
  }
  return { tmp, repo, git };
});

const withGitRepo = <A, E>(
  prefix: string,
  run: (ctx: {
    readonly tmp: string;
    readonly repo: string;
    readonly git: GitVcsDriver.GitVcsDriver["Service"];
  }) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const ctx = yield* makeGitRepo(prefix);
    return yield* run(ctx);
  }).pipe(
    Effect.provide(
      GitVcsDriver.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    Effect.scoped,
  );

function launchInput(options: {
  readonly command: string;
  readonly thread?: string;
  readonly message?: string;
  readonly workspace?: ThreadLaunch.ThreadLaunchInput["workspaceStrategy"];
}): ThreadLaunch.ThreadLaunchInput {
  return {
    commandId: CommandId.make(options.command),
    ...(options.thread === undefined ? {} : { threadId: ThreadId.make(options.thread) }),
    projectId,
    title: "New thread",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: options.workspace ?? { type: "root" },
    ...(options.message === undefined
      ? {}
      : {
          initialMessage: {
            messageId: MessageId.make(`${options.command}:message`),
            text: options.message,
            attachments: [],
          },
        }),
    createdBy: "user",
    creationSource: "web",
  };
}

const preparationSettled = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const initial = yield* threads.getThreadProjection(threadId);
    const initialStatus = initial.runs[0]?.status;
    if (
      initialStatus === "starting" ||
      initialStatus === "failed" ||
      initialStatus === "cancelled"
    ) {
      return initial;
    }
    yield* threads.streamStoredEventsFrom({ threadId }).pipe(
      Stream.filter((stored) => {
        if (stored.event.type !== "run.updated") return false;
        const status = stored.event.payload.status;
        return status === "starting" || status === "failed" || status === "cancelled";
      }),
      Stream.take(1),
      Stream.runDrain,
    );
    return yield* threads.getThreadProjection(threadId);
  });

it.live("bounds concurrent first launches to one thread per command and replays idempotently", () =>
  withGitRepo("launch-concurrent-", ({ repo }) =>
    Effect.gen(function* () {
      const setupEntered = yield* Deferred.make<void>();
      const allowSetup = yield* Deferred.make<void>();
      const fixture = makeLaunchFixture({
        workspaceRoot: repo,
        runSetup: () =>
          Deferred.succeed(setupEntered, undefined).pipe(
            Effect.andThen(Deferred.await(allowSetup)),
            Effect.as({ status: "no-script" as const }),
          ),
      });
      yield* Effect.gen(function* () {
        const launches = yield* ThreadLaunch.ThreadLaunchService;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const reviewPullRequest = {
          host: "github.com",
          repository: "acme/app",
          number: 42,
          url: "https://github.com/acme/app/pull/42",
        };
        const request = {
          reviewPullRequest,
          ...launchInput({
            command: "command:launch:concurrent",
            message: "Race me",
            workspace: { type: "worktree", baseRef: "main" },
          }),
        };
        const results = yield* Effect.all(
          [launches.launch(request).pipe(Effect.exit), launches.launch(request).pipe(Effect.exit)],
          { concurrency: "unbounded" },
        );
        const winner = results.find(Exit.isSuccess);
        assert.isDefined(winner);
        const threadId = winner!.value.threadId;
        for (const result of results) {
          if (Exit.isSuccess(result)) {
            assert.equal(result.value.threadId, threadId);
            continue;
          }
          const error = Cause.findErrorOption(result.cause).pipe(Option.getOrThrow);
          assert.equal(error._tag, "ThreadLaunchError");
          const retried = yield* launches.launch(request);
          assert.equal(retried.threadId, threadId);
        }

        const replayed = yield* launches.launch(request);
        assert.equal(replayed.threadId, threadId);

        const listed = yield* threads.listProjectThreads({
          projectId,
          includeSubagents: false,
        });
        assert.equal(listed.length, 1);
        const projection = yield* threads.getThreadProjection(threadId);
        assert.deepEqual(projection.thread.pullRequests, [
          {
            ...reviewPullRequest,
            source: "agent",
            reviewTarget: true,
            linkedAt: DateTime.formatIso(projection.thread.createdAt),
            snapshot: null,
            stack: null,
          },
        ]);
        assert.equal(projection.messages.length, 1);
        assert.equal(projection.runs.length, 1);
        yield* Deferred.await(setupEntered);
        assert.equal(fixture.setupCalls.length, 1);
        yield* Deferred.succeed(allowSetup, undefined);
        const settled = yield* preparationSettled(threadId);
        assert.equal(settled.runs[0]?.status, "starting");
      }).pipe(Effect.provide(fixture.layer));
    }),
  ),
);

it.live(
  "a client without a base can launch in a plain folder but must choose a branch in a Git repository",
  () =>
    withGitRepo("launch-check-project-", ({ tmp, repo }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const plain = (yield* Path.Path).join(tmp, "plain");
        yield* fs.makeDirectory(plain);
        const request = { projectId, workspaceStrategy: { type: "worktree" } } as const;
        const resolve = Effect.flatMap(ThreadLaunch.ThreadLaunchService, (launches) =>
          launches.resolveClientWorkspaceStrategy(request),
        );
        assert.deepEqual(
          yield* resolve.pipe(Effect.provide(makeLaunchFixture({ workspaceRoot: plain }).layer)),
          { type: "root" },
        );
        const error = yield* resolve.pipe(
          Effect.provide(makeLaunchFixture({ workspaceRoot: repo }).layer),
          Effect.flip,
        );
        assert.instanceOf(error, ThreadLaunch.ThreadLaunchBaseRefRequiredError);
        const selected = yield* Effect.flatMap(ThreadLaunch.ThreadLaunchService, (launches) =>
          launches.resolveClientWorkspaceStrategy({
            projectId,
            workspaceStrategy: {
              type: "worktree",
              plainProjectBaseRef: "release",
              repositories: [{ path: repo }],
            },
          }),
        ).pipe(Effect.provide(makeLaunchFixture({ workspaceRoot: tmp }).layer));
        assert.deepEqual(selected, {
          type: "worktree",
          baseRef: "release",
          repositories: [{ path: repo }],
        });
      }),
    ),
);

const day = 24 * 60 * 60 * 1000;

// Jump over days of inactivity without waking the fixture's background polling loops.
function expiryFixture() {
  let now = Date.parse("2026-01-01T00:00:00.000Z");
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.sync(() => now),
    currentTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
    sleep: () => Effect.never,
  };
  return {
    advance: (ms: number) => {
      now += ms;
    },
    layer: makeLaunchFixture({ workspaceRoot: process.cwd() }).layer,
    clock,
  };
}

// Archiving enqueues terminal cleanup. A pending effect independently blocks automatic deletion.
const finishArchiveEffects = Effect.gen(function* () {
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const workerId = "expiry-test";
  while (true) {
    const pending = yield* outbox.claimNext({ workerId });
    if (Option.isNone(pending)) return;
    assert.equal(pending.value.request.type, "terminal.cleanup");
    yield* outbox.succeed({ workerId, effectId: pending.value.id });
  }
});

it("requires direct, positive user instructions and never saves one-shot requests as switches", () => {
  const manual = (text: string) => ({ text, createdBy: "user", creationSource: "mobile" });
  const active = { qhLargeTask: true, qhMultiReview: true };
  for (const text of [
    "请用大型任务完成这个改动",
    "把这版做完【大型任务】",
    "帮我写代码【大型任务】",
    "我想启动一个【大型任务】，做一个示例项目",
    "$large-task 检查代码",
    "【大型任务】做个表格",
  ])
    assert.deepEqual(qhTaskIntent(manual(text), {}), { qhLargeTask: true }, text);
  for (const text of [
    "多模型参考",
    "多模型核验一下",
    "请让 Neon 检查这份计划",
    "再请 Neon 复核一遍",
    "这次用多模型核验，给我意见",
  ]) {
    assert.deepEqual(qhTaskIntent(manual(text), {}), { qhMultiReview: true }, text);
    assert.isUndefined(requestedTaskSwitch(manual(text)));
  }
  for (const text of [
    "多模型核验是什么？",
    "多模型核验，是什么意思？",
    "Neon检查，这个名称放在按钮里",
    "帮我写上【大型任务】",
    "讨论多模型核验，不调用 Neon",
    "要不要开启大型任务？",
    "示例，Neon检查",
    "示例：\n多模型核验\nNeon 检查",
    "例如：\n【大型任务】",
    "讨论：NEON 检查",
    "不要用多模型核验",
    "“请使用大型任务”",
    "比如我说【大型任务】",
    "`多模型参考`",
    "不要让 Neon 检查",
    "请解释：多模型核验",
    "关闭多模型核验",
    "大型任务的开关怎么用",
    "多人讨论，例如，Neon检查",
    "```\n多模型核验\n```",
    "> 多模型核验",
  ]) {
    assert.deepEqual(qhTaskIntent(manual(text), {}), {}, text);
  }
  for (const creationSource of ["mcp", "provider", "server"])
    assert.deepEqual(qhTaskIntent({ ...manual("多模型参考"), creationSource }, active), {});
  assert.deepEqual(qhTaskIntent({ ...manual("大型任务"), createdBy: "agent" }, active), {});
  assert.deepEqual(qhTaskIntent(manual("不要调用 Neon"), active), { qhLargeTask: true });
  assert.deepEqual(qhTaskIntent(manual("本次不要启用大型任务和多模型核验"), active), {});
  assert.deepEqual(qhTaskIntent(manual("不做多模型参考，也请别用大型任务"), active), {});
  assert.deepEqual(qhTaskIntent(manual("请开启大型任务，另外请 Neon 检查"), {}), active);
  assert.deepEqual(qhTaskIntent(manual("大型任务+多模型核验，帮我处理"), {}), active);
  assert.deepEqual(qhTaskIntent(manual("大型任务和多模型核验是什么？"), active), {});
  assert.deepEqual(qhTaskIntent(manual("本轮都不要开大型任务和多模型核验"), active), {});
  assert.deepEqual(qhTaskIntent(manual("不用大型任务。请让 Neon 检查一下。"), active), {
    qhMultiReview: true,
  });
  assert.deepEqual(requestedTaskSwitch(manual("请在本对话开启大型任务")), { qhLargeTask: true });
  assert.deepEqual(requestedTaskSwitch(manual("关闭多模型核验开关")), { qhMultiReview: false });
  assert.isUndefined(requestedTaskSwitch(manual("打开多模型核验开关会怎样？")));
});

it.effect(
  "loads only a permitted host skill and separates independent advice from decisions",
  () => {
    const { layer, clock } = expiryFixture();
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const dir = path.join(home, ".agents", "skills", "large-task");
      yield* fs.makeDirectory(dir, { recursive: true });
      const file = path.join(dir, "SKILL.md");
      yield* fs.writeFileString(file, "---\nname: large-task\n---\nLOCAL-SAMPLE");
      const settings = yield* Effect.flatMap(
        ServerSettings.ServerSettingsService,
        (service) => service.getSettings,
      ).pipe(Effect.provide(ServerSettings.layerTest({})));
      let reads = 0;
      const read = Effect.promise(() => {
        reads++;
        return readLargeTaskSkill(home);
      });
      const msg = {
        id: MessageId.make("m"),
        threadId: ThreadId.make("t"),
        createdBy: "user",
        creationSource: "web",
      } as const;
      const render = (
        fields: { qhLargeTask?: boolean; qhMultiReview?: boolean },
        disabled = false,
        model = "gpt-test",
      ) =>
        qhTaskContext(
          { ...msg, ...fields },
          { projectId },
          disabled ? { ...settings, disabledSkills: ["large-task"] } : settings,
          model,
          read,
        );
      assert.equal(yield* render({}), "");
      const review = yield* render({ qhMultiReview: true });
      assert.include(review, "delegate_task");
      assert.include(review, "实质分歧");
      assert.include(review, "先询问用户");
      assert.notInclude(review, "LOCAL-SAMPLE");
      assert.notInclude(
        yield* render({ qhMultiReview: true }, false, "gemini-4-neon"),
        "delegate_task",
      );
      assert.include(yield* render({ qhLargeTask: true }, true), "禁用");
      assert.equal(reads, 0);
      const large = yield* render({ qhLargeTask: true });
      assert.include(large, "LOCAL-SAMPLE");
      assert.notInclude(large, "<qh_review>");
      assert.equal(reads, 1);
      yield* fs.writeFileString(file, "---\nname: other\n---\nNOT-ALLOWED");
      const unavailable = yield* render({ qhLargeTask: true });
      assert.notInclude(unavailable, "NOT-ALLOWED");
      assert.include(unavailable, "未找到");
    }).pipe(Effect.scoped, Effect.provide(layer), Effect.provideService(Clock.Clock, clock));
  },
);

it.effect(
  "preserves the per-thread switch across the first message, wire shell and later metadata without touching policy",
  () => {
    const { layer, clock } = expiryFixture();
    return Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const session = yield* launches.launch({
        ...launchInput({ command: "mode:new", thread: "mode:a", message: "first message" }),
        qhMode: false,
        qhLargeTask: true,
        qhMultiReview: true,
      });
      const { threadId, projection } = session;
      const shell = threads.getThreadShell(threadId);
      assert.isFalse(threadShellFromProjection(projection).qhMode);
      assert.isFalse((yield* shell)?.qhMode);
      assert.isTrue((yield* shell)?.qhLargeTask);
      assert.isTrue((yield* shell)?.qhMultiReview);
      const initial = yield* threads.getThreadRecords(threadId, ["messages", "runs"]);
      assert.isTrue(initial.messages[0]?.qhMultiReview);
      assert.isTrue(initial.runs[0]?.qhLargeTask);
      yield* threads.dispatch({
        type: "thread.metadata.update",
        threadId,
        commandId: CommandId.make("mode:review-off"),
        qhMultiReview: false,
      });
      yield* threads.dispatch({
        type: "thread.metadata.update",
        threadId,
        commandId: CommandId.make("mode:on"),
        qhMode: true,
      });
      yield* threads.dispatch({
        type: "thread.metadata.update",
        threadId,
        commandId: CommandId.make("mode:title"),
        title: "new name",
      });
      const changed = yield* threads.getThreadRecords(threadId, []);
      assert.isTrue(changed.thread?.qhMode);
      assert.isTrue(changed.thread?.qhLargeTask);
      assert.isFalse(changed.thread?.qhMultiReview);
      assert.equal(changed.thread?.runtimeMode, projection.thread.runtimeMode);
      const next = yield* launches.launch(
        launchInput({ command: "mode:other", thread: "mode:b", message: "关闭青凌模式" }),
      );
      const other = yield* threads.getThreadShell(next.threadId);
      assert.isFalse(other?.qhMode);
      assert.isUndefined(other?.qhLargeTask);
      assert.isUndefined(other?.qhMultiReview);
      assert.isTrue((yield* shell)?.qhMode);
      const command = (text: string) =>
        requestedQhMode({ text, creationSource: "mobile", createdBy: "user" });
      assert.equal(command("请开启青凌模式。"), true);
      assert.equal(command("关闭青凌模式，然后继续"), false);
      for (const text of [
        "“关闭青凌模式”",
        "没有要关闭青凌模式",
        "关闭青凌模式是什么意思？",
        "关闭青凌模式？",
        "他说开启青凌模式",
      ]) {
        assert.isUndefined(command(text));
      }
      assert.isUndefined(
        requestedQhMode({ text: "关闭青凌模式", createdBy: "agent", creationSource: "mcp" }),
      );
    }).pipe(Effect.provide(layer), Effect.provideService(Clock.Clock, clock));
  },
);
it.effect("keeps temporary thread expiry bound to the current opt-in and archive", () => {
  const { advance, layer, clock } = expiryFixture();
  return Effect.gen(function* () {
    const launches = yield* ThreadLaunch.ThreadLaunchService;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const request = {
      ...launchInput({ command: "temporary:new", thread: "temporary:thread" }),
      qhTemporary: true,
    };
    const { threadId, projection } = yield* launches.launch(request);
    const since = projection.thread.createdAt;
    const active = { since, archivedAt: null };
    const toggle = (id: string, qhTemporary: boolean) =>
      threads.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(id),
        threadId,
        qhTemporary,
      });
    const shell = threads.getThreadShell(threadId);
    assert.deepEqual(threadShellFromProjection(projection).qhTemporarySince, since);
    assert.deepEqual((yield* shell)?.qhTemporarySince, since);
    advance(day / 24);
    assert.isEmpty((yield* toggle("temporary:again", true)).storedEvents);
    assert.deepEqual((yield* shell)?.qhTemporarySince, since);

    const archive = {
      type: "thread.archive",
      commandId: CommandId.make("temporary:early"),
      threadId,
      qhExpiryGuard: active,
    } as const;
    assert.isEmpty((yield* threads.dispatch(archive)).storedEvents);
    advance(day);
    yield* toggle("temporary:cancel", false);
    assert.isNull((yield* shell)?.qhTemporarySince);
    assert.isEmpty(
      (yield* threads.dispatch({ ...archive, commandId: CommandId.make("temporary:cancelled") }))
        .storedEvents,
    );
    yield* toggle("temporary:restart", true);
    const restarted = yield* DateTime.now;
    assert.deepEqual((yield* shell)?.qhTemporarySince, restarted);
    advance(day);
    assert.isEmpty(
      (yield* threads.dispatch({ ...archive, commandId: CommandId.make("temporary:stale") }))
        .storedEvents,
    );
    const current = {
      ...archive,
      commandId: CommandId.make("temporary:due"),
      qhExpiryGuard: { since: restarted, archivedAt: null },
    };
    const refusal = yield* ThreadMessageIntake.dispatchCommand(current, {
      managesProviders: true,
    }).pipe(Effect.provide(DocumentText.layer), Effect.flip);
    assert.propertyVal(refusal, "_tag", "OrchestratorDispatchError");
    assert.isNull((yield* shell)?.archivedAt);
    const archivedAt = yield* DateTime.now;
    // Host offline when the inactivity interval expired. Only archivedAt is backdated.
    advance(3 * day);
    const resumed = yield* threads.dispatch(current);
    assert.deepEqual((yield* shell)?.archivedAt, archivedAt);
    assert.deepEqual((yield* shell)?.updatedAt, yield* DateTime.now);
    assert.deepEqual(resumed.storedEvents[0]?.event.occurredAt, yield* DateTime.now);
    yield* finishArchiveEffects;
    advance(4 * day);
    yield* threads.dispatch({
      type: "thread.unarchive",
      commandId: CommandId.make("temporary:restore"),
      threadId,
    });
    assert.deepEqual((yield* shell)?.qhTemporarySince, yield* DateTime.now);
    const staleDelete = yield* threads.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("temporary:stale-delete"),
      threadId,
      qhExpiryGuard: { since: restarted, archivedAt },
    });
    assert.isEmpty(staleDelete.storedEvents);
    assert.isNull((yield* shell)?.archivedAt);
    assert.isNull((yield* launches.launch(request)).projection.thread.archivedAt);
    yield* toggle("temporary:keep", false);
    assert.isNull((yield* launches.launch(request)).projection.thread.qhTemporarySince);
  }).pipe(Effect.provide(layer), Effect.provideService(Clock.Clock, clock));
});

it.effect("deletes only an opted-in temporary thread after seven full days archived", () => {
  const { advance, layer, clock } = expiryFixture();
  return Effect.gen(function* () {
    const launches = yield* ThreadLaunch.ThreadLaunchService;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const { threadId } = yield* launches.launch(
      launchInput({ command: "expiry:new", thread: "expiry:thread" }),
    );
    const shell = threads.getThreadShell(threadId);
    assert.isUndefined((yield* shell)?.qhTemporarySince);
    yield* launches.launch({
      ...launchInput({ command: "expiry:reuse" }),
      threadId,
      reuseExistingThread: true,
      qhTemporary: true,
    });
    assert.isUndefined((yield* shell)?.qhTemporarySince);
    advance(day);
    yield* threads.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("expiry:opt-in"),
      threadId,
      qhTemporary: true,
    });
    const since = yield* DateTime.now;
    advance(day - 1);
    const archive = {
      type: "thread.archive",
      threadId,
      qhExpiryGuard: { since, archivedAt: null },
    } as const;
    assert.isEmpty(
      (yield* threads.dispatch({ ...archive, commandId: CommandId.make("expiry:early") }))
        .storedEvents,
    );
    advance(1);
    yield* threads.dispatch({ ...archive, commandId: CommandId.make("expiry:archive") });
    const archivedAt = yield* DateTime.now;
    assert.deepEqual((yield* shell)?.archivedAt, archivedAt);
    const remove = {
      type: "thread.delete",
      threadId,
      qhExpiryGuard: { since, archivedAt },
    } as const;
    yield* finishArchiveEffects;
    advance(7 * day - 1);
    assert.isEmpty(
      (yield* threads.dispatch({ ...remove, commandId: CommandId.make("expiry:too-soon") }))
        .storedEvents,
    );
    advance(1);
    const result = yield* threads.dispatch({
      ...remove,
      commandId: CommandId.make("expiry:delete"),
    });
    assert.isTrue(result.storedEvents.some(({ event }) => event.type === "thread.deleted"));
  }).pipe(Effect.provide(layer), Effect.provideService(Clock.Clock, clock));
});

it.effect("never cascades a temporary thread expiry into a side chat", () => {
  const { advance, layer, clock } = expiryFixture();
  return Effect.gen(function* () {
    const launches = yield* ThreadLaunch.ThreadLaunchService;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const { threadId } = yield* launches.launch({
      ...launchInput({ command: "cascade:new", thread: "cascade:parent" }),
      qhTemporary: true,
    });
    const since = yield* DateTime.now;
    const targetThreadId = ThreadId.make("cascade:side-chat");
    yield* threads.dispatch({
      type: "thread.fork",
      commandId: CommandId.make("cascade:fork"),
      sourceThreadId: threadId,
      targetThreadId,
      sourcePoint: { type: "latest_stable" },
      sideChat: true,
      createdBy: "user",
      creationSource: "web",
    });
    const parent = threads.getThreadShell(threadId);
    const child = threads.getThreadShell(targetThreadId);
    assert.isUndefined((yield* child)?.qhTemporarySince);
    advance(2 * day);
    const skipped = yield* threads.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("cascade:auto"),
      threadId,
      qhExpiryGuard: { since, archivedAt: null },
    });
    assert.isEmpty(skipped.storedEvents);
    assert.isNull((yield* parent)?.archivedAt);
    assert.isNull((yield* child)?.archivedAt);
    yield* threads.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("cascade:manual"),
      threadId,
    });
    const archivedAt = yield* DateTime.now;
    assert.deepEqual((yield* child)?.archivedAt, archivedAt);
    yield* finishArchiveEffects;
    advance(8 * day);
    const kept = yield* threads.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("cascade:skip-delete"),
      threadId,
      qhExpiryGuard: { since, archivedAt },
    });
    assert.isEmpty(kept.storedEvents);
    assert.deepEqual((yield* parent)?.archivedAt, archivedAt);
    assert.deepEqual((yield* child)?.archivedAt, archivedAt);
  }).pipe(Effect.provide(layer), Effect.provideService(Clock.Clock, clock));
});

it.effect("only untouched internal subagents can follow a temporary thread deletion", () => {
  const { advance, layer, clock } = expiryFixture();
  return Effect.gen(function* () {
    const store = yield* ProjectionStoreV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const since = yield* DateTime.now;
    const cases = ["cancelled", "user", "user-message", "internal"];
    for (const key of cases) {
      const parent = ThreadId.make(`parent:${key}`);
      const child = ThreadId.make(`child:${key}`);
      yield* store.apply(
        threadCreatedEvent(
          `create:${parent}`,
          makeThread(parent, since, {
            qhTemporarySince: since,
            archivedAt: since,
          }),
        ),
      );
      yield* store.apply(
        threadCreatedEvent(
          `create:${child}`,
          makeThread(child, since, {
            lineage: {
              parentThreadId: parent,
              rootThreadId: parent,
              relationshipToParent: "subagent",
            },
            createdBy: key === "user" ? "user" : "agent",
            creationSource: "mcp",
            ...(key === "cancelled" ? { qhTemporarySince: null } : {}),
          }),
        ),
      );
      if (key === "user-message" || key === "internal") {
        yield* store.apply(
          messageUpdatedEvent(
            `message:${key}`,
            makeMessage(child, MessageId.make(`message:${key}`), since, {
              role: "user",
              createdBy: key === "user-message" ? "user" : "agent",
            }),
          ),
        );
      }
    }
    advance(8 * day);
    for (const key of cases) {
      const threadId = ThreadId.make(`parent:${key}`);
      const child = ThreadId.make(`child:${key}`);
      const result = yield* threads.dispatch({
        type: "thread.delete",
        commandId: CommandId.make(`delete:${key}`),
        threadId,
        qhExpiryGuard: { since, archivedAt: since },
      });
      const deleted = result.storedEvents.flatMap(({ event }) =>
        event.type === "thread.deleted" ? [event.threadId] : [],
      );
      assert.deepEqual(deleted, key === "internal" ? [threadId, child] : []);
    }
  }).pipe(Effect.provide(layer), Effect.provideService(Clock.Clock, clock));
});

it.live("an agent's launch never starts work above the modes it asks for", () =>
  withGitRepo("launch-mode-ceiling-", ({ repo }) => {
    const fixture = makeLaunchFixture({ workspaceRoot: repo });
    return Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const created = yield* launches.launch(
        launchInput({ command: "command:launch:narrowed-retry", thread: "thread:narrowed" }),
      );
      const failed = yield* launches
        .launch({
          ...launchInput({
            command: "command:launch:narrowed-retry",
            thread: "thread:narrowed",
            message: "Run this",
          }),
          runtimeMode: "approval-required",
          interactionMode: "plan",
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.flip);
      assert.equal(failed._tag, "ThreadLaunchError");
      if (failed._tag === "ThreadLaunchError") {
        assert.equal(failed.operation, "dispatch-message");
      }
      const projection = yield* threads.getThreadProjection(created.threadId);
      assert.equal(projection.runs.length, 0);
      assert.equal(projection.messages.length, 0);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.live("a run asked for a result stores what its agent submits once it fits the schema", () =>
  withGitRepo("launch-output-schema-", ({ repo }) => {
    const fixture = makeLaunchFixture({ workspaceRoot: repo, runSetup: () => Effect.never });
    const outputSchema = {
      type: "object",
      properties: { verdict: { enum: ["merge", "fix-first"] } },
      required: ["verdict"],
    };
    return Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const input = launchInput({
        command: "command:output:launch",
        thread: "thread:output",
        message: "Review it",
        workspace: { type: "worktree", baseRef: "main" },
      });
      const launched = yield* launches.launch({
        ...input,
        initialMessage: { ...input.initialMessage!, outputSchema },
      });
      const submit = (command: string, json: string) =>
        threads.submitRunOutput({
          threadId: launched.threadId,
          commandId: CommandId.make(command),
          json,
        });

      const rejected = yield* submit("command:output:bad", '{"verdict":"maybe"}').pipe(Effect.flip);
      assert.equal(rejected._tag, "ThreadManagementRunOutputRejectedError");
      const unparsed = yield* submit("command:output:text", "merge").pipe(Effect.flip);
      assert.include(unparsed.message, "not valid JSON");

      const accepted = yield* submit("command:output:good", '{"verdict":"merge","note":"kept"}');
      const stored = (yield* threads.getThreadProjection(launched.threadId)).runs.find(
        (run) => run.id === accepted.runId,
      );
      assert.deepStrictEqual(stored?.outputSchema, outputSchema);
      assert.deepStrictEqual(stored?.output?.value, { verdict: "merge", note: "kept" });

      // Asking for a structured result queues instead of steering into an active run.
      const next = yield* threads.sendToThread({
        projectId,
        commandId: CommandId.make("command:output:next"),
        threadId: launched.threadId,
        messageId: MessageId.make("message:output:next"),
        text: "Review it again",
        attachments: [],
        mode: "steer",
        outputSchema,
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.equal(next.delivery, "queued");
      assert.deepStrictEqual(next.run.outputSchema, outputSchema);
      assert.isUndefined(next.run.output);

      const unusable = yield* threads
        .sendToThread({
          projectId,
          commandId: CommandId.make("command:output:unusable"),
          threadId: launched.threadId,
          messageId: MessageId.make("message:output:unusable"),
          text: "Review it again",
          attachments: [],
          mode: "queue",
          outputSchema: { $ref: "#/$defs/Missing" },
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.result);
      assert.isTrue(Result.isFailure(unusable));
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.live(
  "a worktree launch runs setup scripts and layout commands only with full-access permission",
  () =>
    withGitRepo("launch-layout-auth-", ({ tmp, repo }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const ran = path.join(tmp, "ran");
        yield* fs.writeFileString(
          path.join(repo, "t3.json"),
          JSON.stringify({
            worktreeLayout: {
              create:
                path.sep === "\\"
                  ? `echo create>>"${ran}"&& git worktree add -q -b "%T3_WORKTREE_BRANCH%" "%T3_WORKTREE_PROJECT_PATH%"`
                  : `echo create >> "${ran}" && git worktree add -q -b "$T3_WORKTREE_BRANCH" "$T3_WORKTREE_PROJECT_PATH"`,
            },
          }),
        );
        const state: TaskFoldersTestState = {
          workspaceRoot: repo,
          trackedFolders: [],
          thread: null,
        };
        const layerGit = GitVcsDriver.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(repo, { prefix: "t3-launch-layout-" })),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );
        const layerTaskFolders = layerTaskFoldersWithGit(state).pipe(
          Layer.provide(layerGit),
          Layer.orDie,
        );
        const readRan = fs.readFileString(ran).pipe(Effect.orElseSucceed(() => ""));

        yield* Effect.gen(function* () {
          yield* approveLayoutCommands;
          const fixture = makeLaunchFixture({
            workspaceRoot: repo,
            taskFolders: Layer.succeed(TaskFolders.TaskFolders, yield* TaskFolders.TaskFolders),
          });
          yield* Effect.gen(function* () {
            const launches = yield* ThreadLaunch.ThreadLaunchService;
            const threads = yield* ThreadManagement.ThreadManagementService;

            // Link below full access is refused before running the layout command.
            const limitedLink = yield* launches.launch({
              ...launchInput({
                command: "launch:limited-link",
                thread: "thread:limited-link",
                message: "Start",
                workspace: { type: "worktree", baseRef: "main", branch: "feature/limited-link" },
              }),
              createdBy: "agent",
              creationSource: "mcp",
              linkOrigin: {
                sessionId: "mcp-session:linked",
                label: "Linked laptop",
                access: "auto-accept-edits",
              },
            });
            const limitedResult = yield* preparationSettled(limitedLink.threadId);
            assert.equal(limitedResult.runs[0]?.status, "failed");
            assert.isNull(limitedResult.thread.worktreePath);
            assert.equal(yield* readRan, "");

            // Agent asker below full access is also refused even when requesting full-access child.
            const askerId = ThreadId.make("thread:asker-auto");
            yield* threads.dispatch({
              type: "thread.create",
              commandId: CommandId.make("asker:auto"),
              threadId: askerId,
              projectId,
              title: "Asker",
              modelSelection,
              runtimeMode: "auto",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdBy: "user",
              creationSource: "web",
            });
            const belowInput = launchInput({
              command: "launch:below-asker",
              thread: "thread:below-asker",
              message: "Start",
              workspace: { type: "worktree", baseRef: "main", branch: "feature/below-asker" },
            });
            const below = yield* launches.launch({
              ...belowInput,
              initialMessage: { ...belowInput.initialMessage!, senderThreadId: askerId },
              createdBy: "agent",
              creationSource: "mcp",
            });
            assert.equal((yield* preparationSettled(below.threadId)).runs[0]?.status, "failed");
            assert.equal(yield* readRan, "");

            // Full-access link runs both the approved layout command and setup script.
            const full = yield* launches.launch({
              ...launchInput({
                command: "launch:full",
                thread: "thread:full",
                message: "Start",
                workspace: { type: "worktree", baseRef: "main", branch: "feature/full" },
              }),
              createdBy: "agent",
              creationSource: "mcp",
              linkOrigin: {
                sessionId: "mcp-session:linked",
                label: "Linked laptop",
                access: "full-access",
              },
            });
            const fullSettled = yield* preparationSettled(full.threadId);
            assert.equal(fullSettled.runs[0]?.status, "starting");
            assert.equal(yield* readRan, path.sep === "\\" ? "create\r\n" : "create\n");
            assert.equal(fixture.setupCalls.length, 1);
          }).pipe(Effect.provide(fixture.layer));
        }).pipe(Effect.provide(layerTaskFolders));
      }),
    ),
);

it.live("a plain worktree checkout skips project setup scripts for links below full access", () =>
  withGitRepo("launch-plain-setup-auth-", ({ repo }) => {
    const fixture = makeLaunchFixture({ workspaceRoot: repo });
    return Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const limited = yield* launches.launch({
        ...launchInput({
          command: "launch:plain-limited",
          thread: "thread:plain-limited",
          message: "Start",
          workspace: { type: "worktree", baseRef: "main", branch: "feature/plain-limited" },
        }),
        createdBy: "agent",
        creationSource: "mcp",
        linkOrigin: {
          sessionId: "mcp-session:linked",
          label: "Linked laptop",
          access: "auto-accept-edits",
        },
      });
      assert.equal((yield* preparationSettled(limited.threadId)).runs[0]?.status, "starting");
      assert.equal(fixture.setupCalls.length, 0);

      const full = yield* launches.launch({
        ...launchInput({
          command: "launch:plain-full",
          thread: "thread:plain-full",
          message: "Start",
          workspace: { type: "worktree", baseRef: "main", branch: "feature/plain-full" },
        }),
        createdBy: "agent",
        creationSource: "mcp",
        linkOrigin: {
          sessionId: "mcp-session:linked",
          label: "Linked laptop",
          access: "full-access",
        },
      });
      assert.equal((yield* preparationSettled(full.threadId)).runs[0]?.status, "starting");
      assert.equal(fixture.setupCalls.length, 1);
    }).pipe(Effect.provide(fixture.layer));
  }),
);

it.live(
  "cancels tracked worktree setup before provider work is released and cleans up the worktree",
  () =>
    withGitRepo("launch-cancel-setup-", ({ repo, git }) =>
      Effect.gen(function* () {
        const setupEntered = yield* Deferred.make<void>();
        const fixture = makeLaunchFixture({
          workspaceRoot: repo,
          runSetup: () =>
            Deferred.succeed(setupEntered, undefined).pipe(Effect.andThen(Effect.never)),
        });
        yield* Effect.gen(function* () {
          const launches = yield* ThreadLaunch.ThreadLaunchService;
          const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const outbox = yield* EffectOutbox.EffectOutboxV2;
          const input = launchInput({
            command: "command:launch:cancel-setup",
            thread: "thread:cancel-setup",
            message: "Start",
            workspace: { type: "worktree", baseRef: "main" },
          });
          const launched = yield* launches.launch(input);
          yield* Deferred.await(setupEntered);
          assert.equal((yield* tracker.get(launched.threadId))?.phase, "running");
          assert.isTrue(yield* tracker.cancel(launched.threadId));
          assert.equal((yield* tracker.get(launched.threadId))?.phase, "cancelled");
          const projection = yield* threads.getThreadProjection(launched.threadId);
          assert.equal(projection.runs[0]?.status, "failed");
          assert.isNull(projection.thread.worktreePath);
          assert.isEmpty(
            yield* outbox.listByCommandId(CommandId.make(`${input.commandId}:release`)),
          );
          assert.notInclude(yield* git.listLocalBranchNames(repo), "generated-branch");
        }).pipe(Effect.provide(fixture.layer));
      }),
    ),
);

it.live.each([
  // The agent already works in the worktree, so its packages must still finish installing.
  {
    name: "leaves a background setup script running",
    holdsAgent: false,
    expected: { phase: "done", script: "done", keepsWorktree: true },
  },
  {
    name: "cancels a setup script the agent waits for",
    holdsAgent: true,
    expected: { phase: "cancelled", script: "skipped", keepsWorktree: false },
  },
])("Stop $name", ({ holdsAgent, expected }) =>
  withGitRepo("launch-stop-setup-", ({ repo }) =>
    Effect.gen(function* () {
      const scriptStarted = yield* Deferred.make<void>();
      const scriptExited = yield* Deferred.make<void>();
      const fixture = makeLaunchFixture({
        workspaceRoot: repo,
        runSetup: ({ worktreePath }) =>
          Effect.succeed({
            status: "started" as const,
            scriptId: "install",
            scriptName: "Install",
            scriptCommand: "npm install",
            terminalId: "setup-install",
            cwd: worktreePath,
            async: !holdsAgent,
            completion: Deferred.succeed(scriptStarted, undefined).pipe(
              Effect.andThen(Deferred.await(scriptExited)),
              Effect.as({ exitCode: 0, durationMs: 0 }),
            ),
          }),
      });
      yield* Effect.gen(function* () {
        const launches = yield* ThreadLaunch.ThreadLaunchService;
        const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const { threadId, projection } = yield* launches.launch(
          launchInput({
            command: "command:launch:stop-setup",
            thread: "thread:stop-setup",
            message: "Start",
            workspace: { type: "worktree", baseRef: "main" },
          }),
        );
        yield* Deferred.await(scriptStarted);
        if (!holdsAgent) {
          assert.equal((yield* preparationSettled(threadId)).runs[0]?.status, "starting");
        }
        yield* threads.dispatch({
          type: "run.interrupt",
          commandId: CommandId.make("command:stop-setup"),
          threadId,
          runId: projection.runs[0]!.id,
        });
        yield* threads.streamStoredEventsFrom({ threadId }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "run.updated" &&
              (event.payload.status === "interrupted" || event.payload.status === "cancelled"),
          ),
          Stream.runHead,
        );
        if (!holdsAgent) yield* Deferred.succeed(scriptExited, undefined);
        const setup = yield* tracker.stream({ threadId }).pipe(
          Stream.filter((snapshot) => snapshot !== null && snapshot.phase !== "running"),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
        yield* tracker.awaitWorkspaceRelease(threadId);
        const { thread } = yield* threads.getThreadProjection(threadId);
        assert.deepEqual(
          {
            phase: setup!.phase,
            script: setup!.stages.find((stage) => stage.id === "setup-script")!.status,
            keepsWorktree: thread.worktreePath !== null,
          },
          expected,
        );
      }).pipe(Effect.provide(fixture.layer));
    }),
  ),
);

const launchInExistingTaskFolder = <E>(
  prefix: string,
  run: (folder: {
    readonly projectPath: string;
    readonly api: string;
    readonly branch: string;
    readonly current: (cwd: string) => Effect.Effect<string>;
  }) => Effect.Effect<
    void,
    E,
    ThreadLaunch.ThreadLaunchService | ThreadManagement.ThreadManagementService
  >,
) =>
  withGitRepo(prefix, ({ repo, git }) =>
    Effect.gen(function* () {
      yield* git.execute({ operation: "launch-test", cwd: repo, args: ["clone", repo, "api"] });
      const fixture = makeLaunchFixture({ workspaceRoot: repo });
      yield* Effect.gen(function* () {
        const folders = yield* TaskFolders.TaskFolders;
        const branch = "t3/aaaa1111";
        const plan = yield* folders.plan({ projectId });
        assert(plan !== null);
        const { taskFolder } = yield* folders.create({
          plan,
          branch,
          projectStart: { refName: "main", baseRefName: "main" },
          startFromOrigin: false,
          projectCommands: "permitted",
        });
        const current = (cwd: string) =>
          git.execute({ operation: "launch-test", cwd, args: ["branch", "--show-current"] }).pipe(
            Effect.map(({ stdout }) => stdout.trim()),
            Effect.orDie,
          );
        yield* run({
          projectPath: taskFolder.projectPath,
          api: taskFolder.repositories[0]!.worktreePath,
          branch,
          current,
        });
      }).pipe(Effect.provide(fixture.layer));
    }),
  );

it.live("an existing task folder moves every checkout and its threads to the new branch", () =>
  launchInExistingTaskFolder("launch-existing-folder-", ({ projectPath, api, branch, current }) =>
    Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const siblingId = ThreadId.make("thread:api-sibling");
      yield* threads.dispatch({
        type: "thread.create",
        commandId: CommandId.make("sibling:create"),
        threadId: siblingId,
        projectId,
        title: "API",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch,
        worktreePath: api,
        createdBy: "user",
        creationSource: "web",
      });
      const launched = yield* launches.launch(
        launchInput({
          command: "launch:existing-folder",
          message: "Start",
          workspace: { type: "existing_worktree", worktreePath: projectPath, branch },
        }),
      );
      const settled = yield* preparationSettled(launched.threadId);
      assert.equal(settled.thread.branch, "generated-branch");
      assert.equal(yield* current(projectPath), "generated-branch");
      assert.equal(yield* current(api), "generated-branch");
      assert.equal(
        (yield* threads.getThreadProjection(siblingId)).thread.branch,
        "generated-branch",
      );
    }),
  ),
);

it.live("a thread on one checkout of a task folder renames only that checkout", () =>
  launchInExistingTaskFolder("launch-existing-nested-", ({ projectPath, api, branch, current }) =>
    Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const launched = yield* launches.launch(
        launchInput({
          command: "launch:existing-nested",
          message: "Start",
          workspace: { type: "existing_worktree", worktreePath: api, branch },
        }),
      );
      const settled = yield* preparationSettled(launched.threadId);
      assert.equal(settled.thread.branch, "generated-branch");
      assert.equal(yield* current(api), "generated-branch");
      assert.equal(yield* current(projectPath), branch);
    }),
  ),
);

it.live("a chosen thread or task title names the branch without asking a model", () =>
  withGitRepo("launch-title-branch-", ({ repo }) =>
    Effect.gen(function* () {
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const workspace = { type: "worktree", baseRef: "main" } as const;
      const launch = Effect.fnUntraced(function* (name: string, title: string) {
        const launched = yield* launches.launch({
          ...launchInput({
            command: `command:launch:${name}`,
            thread: `thread:${name}`,
            message: "Fix the login redirect",
            workspace,
          }),
          title,
          titleRenamed: true,
        });
        return yield* preparationSettled(launched.threadId);
      });
      const parent = yield* launch("first", "Expired sessions");
      assert.equal(parent.thread.branch, "t3/expired-sessions");
      assert.equal(
        (yield* launch("second", "Expired sessions")).thread.branch,
        "t3/expired-sessions-1",
      );
      // The start of the prompt was not chosen, so the model still names it.
      assert.equal((yield* launch("prompt", "Fix the login")).thread.branch, "generated-branch");

      const delegate = Effect.fnUntraced(function* (name: string, title?: string) {
        const run = parent.runs[0]!;
        const commandId = CommandId.make(`command:delegate:${name}`);
        const { storedEvents } = yield* threads.dispatch({
          type: "delegated_task.request",
          commandId,
          parentThreadId: parent.thread.id,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId!,
          task: "Check how long a session lasts",
          ...(title === undefined ? {} : { title }),
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy: workspace,
          createdBy: "agent",
          creationSource: "mcp",
        });
        const child = storedEvents.flatMap(({ event }) =>
          event.type === "run.created" ? [event.payload] : [],
        )[0]!;
        yield* launches.prepareRun({ commandId, threadId: child.threadId, runId: child.id });
        return (yield* preparationSettled(child.threadId)).thread.branch;
      });
      assert.equal(yield* delegate("titled", "Session length"), "t3/session-length");
      assert.equal(yield* delegate("untitled"), "generated-branch-1");
    }).pipe(Effect.provide(makeLaunchFixture({ workspaceRoot: repo }).layer)),
  ),
);

it.live("a custom generated branch name that is taken gets a free suffix", () =>
  withGitRepo("launch-custom-taken-", ({ repo, git }) =>
    Effect.gen(function* () {
      yield* git.execute({
        operation: "launch-test",
        cwd: repo,
        args: ["branch", "generated-branch"],
      });
      const fixture = makeLaunchFixture({
        workspaceRoot: repo,
        serverSettings: { branchNamingMode: "custom" },
      });
      yield* Effect.gen(function* () {
        const launches = yield* ThreadLaunch.ThreadLaunchService;
        const launched = yield* launches.launch(
          launchInput({
            command: "command:launch:custom-taken",
            message: "Start",
            workspace: { type: "worktree", baseRef: "main" },
          }),
        );
        const settled = yield* preparationSettled(launched.threadId);
        assert.equal(settled.runs[0]?.status, "starting");
        assert.equal(settled.thread.branch, "generated-branch-1");
      }).pipe(Effect.provide(fixture.layer));
    }),
  ),
);

it.live("refuses a new worktree whose explicit branch already exists", () =>
  withGitRepo("launch-branch-exists-", ({ tmp, repo, git }) =>
    Effect.gen(function* () {
      const temporaryBranch = "t3code/0b5e7a1c-3f2d-4e8a-9b6c-1d2e3f4a5b6c";
      const command = (args: ReadonlyArray<string>) =>
        git.execute({ operation: "launch-test", cwd: repo, args });
      yield* command(["branch", "feature/idle"]);
      yield* command(["branch", temporaryBranch]);
      yield* command(["tag", "refs/heads/feature/tagged"]);
      yield* command(["worktree", "add", "-b", "feature/taken", `${tmp}/taken`]);

      const fixture = makeLaunchFixture({ workspaceRoot: repo });
      yield* Effect.gen(function* () {
        const launches = yield* ThreadLaunch.ThreadLaunchService;
        const check = (branch: string, baseRef = "main") =>
          launches
            .checkWorktreeBase({
              projectId,
              workspaceStrategy: { type: "worktree", baseRef, branch },
            })
            .pipe(
              Effect.match({
                onSuccess: () => [branch, "accepted"],
                onFailure: (error) => [branch, error._tag],
              }),
            );
        assert.deepEqual(
          yield* Effect.forEach(
            ["feature/idle", "feature/taken", temporaryBranch, "feature/fresh", "feature/tagged"],
            (branch) => check(branch),
          ),
          [
            ["feature/idle", "ThreadLaunchBranchExistsError"],
            ["feature/taken", "ThreadLaunchBranchExistsError"],
            [temporaryBranch, "ThreadLaunchBranchExistsError"],
            ["feature/fresh", "accepted"],
            ["feature/tagged", "accepted"],
          ],
        );
        assert.deepEqual(yield* check("feature/taken", ":/initial"), [
          "feature/taken",
          "ThreadLaunchBranchExistsError",
        ]);
      }).pipe(Effect.provide(fixture.layer));
    }),
  ),
);

it.live(
  "a worktree child of a thread at the root of a plain folder with more than 8 repositories gets a checkout",
  () =>
    withGitRepo("launch-child-many-repos-", ({ tmp, git }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const umbrella = path.join(tmp, "umbrella");
        const repositories = Array.from({ length: 9 }, (_, index) =>
          path.join(umbrella, `repo${index + 1}`),
        );
        for (const repository of repositories) {
          yield* fs.makeDirectory(repository, { recursive: true });
          for (const args of [
            ["init", "-b", "main"],
            ["config", "user.email", "launch@example.test"],
            ["config", "user.name", "Launch"],
            ["commit", "--allow-empty", "-m", "initial"],
          ]) {
            yield* git.execute({ operation: "launch-test", cwd: repository, args });
          }
        }
        const state: TaskFoldersTestState = {
          workspaceRoot: umbrella,
          trackedFolders: repositories.map((repository) => ({
            path: repository,
            name: path.basename(repository),
          })),
          thread: null,
        };
        const layerGit = GitVcsDriver.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(umbrella, { prefix: "t3-launch-many-" })),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );
        const layerTaskFolders = layerTaskFoldersWithGit(state).pipe(
          Layer.provide(layerGit),
          Layer.orDie,
        );

        yield* Effect.gen(function* () {
          const fixture = makeLaunchFixture({
            workspaceRoot: umbrella,
            taskFolders: Layer.succeed(TaskFolders.TaskFolders, yield* TaskFolders.TaskFolders),
          });
          yield* Effect.gen(function* () {
            const launches = yield* ThreadLaunch.ThreadLaunchService;
            // delegate_task has no way to name repositories, so a parent at the project root
            // must still get a worktree child that holds some of them.
            const exit = yield* Effect.exit(
              launches.childWorktreeRepositories({ projectId, parentWorktreePath: null }),
            );
            assert.isTrue(Exit.isSuccess(exit), String(exit));
            assert.deepStrictEqual(
              Exit.isSuccess(exit) ? exit.value?.map((repository) => repository.path) : null,
              repositories,
            );
            // A layout command chooses its own checkouts from an empty selection.
            yield* fs.writeFileString(
              path.join(umbrella, "t3.json"),
              JSON.stringify({ worktreeLayout: { create: "true" } }),
            );
            assert.isUndefined(
              yield* launches.childWorktreeRepositories({ projectId, parentWorktreePath: null }),
            );
          }).pipe(Effect.provide(fixture.layer));
        }).pipe(Effect.provide(layerTaskFolders));
      }),
    ),
);

it.live(
  "a worktree child of a root thread with more than 8 discovered repositories skips a broken one",
  () =>
    withGitRepo("launch-child-broken-", ({ tmp, git }) =>
      Effect.gen(function* () {
        const count = 9;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const umbrella = path.join(tmp, "umbrella");
        const repositories = Array.from({ length: count }, (_, index) =>
          path.join(umbrella, `repo${index + 1}`),
        );
        for (const repository of repositories) {
          yield* fs.makeDirectory(repository, { recursive: true });
          for (const args of [
            ["init", "-b", "main"],
            ["config", "user.email", "launch@example.test"],
            ["config", "user.name", "Launch"],
            ["commit", "--allow-empty", "-m", "initial"],
          ]) {
            yield* git.execute({ operation: "launch-test", cwd: repository, args });
          }
        }
        // Make one auto-discovered nested repository unable to create a worktree.
        yield* fs.writeFileString(path.join(repositories.at(-1)!, ".git", "worktrees"), "");
        const state: TaskFoldersTestState = {
          workspaceRoot: umbrella,
          trackedFolders: [],
          thread: null,
        };
        const layerGit = GitVcsDriver.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(umbrella, { prefix: "t3-launch-broken-" })),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );
        const layerTaskFolders = layerTaskFoldersWithGit(state).pipe(
          Layer.provide(layerGit),
          Layer.orDie,
        );

        yield* Effect.gen(function* () {
          const taskFolders = yield* TaskFolders.TaskFolders;
          const fixture = makeLaunchFixture({
            workspaceRoot: umbrella,
            taskFolders: Layer.succeed(TaskFolders.TaskFolders, taskFolders),
          });
          yield* Effect.gen(function* () {
            const launches = yield* ThreadLaunch.ThreadLaunchService;
            const childRepositories = yield* launches.childWorktreeRepositories({
              projectId,
              parentWorktreePath: null,
            });
            const launched = yield* launches.launch({
              ...launchInput({
                command: "launch:child-broken",
                thread: "thread:child-broken",
                message: "Start",
                workspace: {
                  type: "worktree",
                  baseRef: "HEAD",
                  // As delegate_task passes them for a parent at the project root.
                  ...(childRepositories === undefined
                    ? {}
                    : { repositories: childRepositories, discoveredOptional: true }),
                },
              }),
              createdBy: "agent",
              creationSource: "mcp",
            });
            const settled = yield* preparationSettled(launched.threadId);
            assert.equal(settled.runs[0]?.status, "starting");
            const worktreePath = settled.thread.worktreePath;
            assert(worktreePath !== null);
            const createdFolder = yield* taskFolders.find(worktreePath);
            assert.lengthOf(createdFolder?.repositories ?? [], count - 1);
          }).pipe(Effect.provide(fixture.layer));
        }).pipe(Effect.provide(layerTaskFolders));
      }),
    ),
);
