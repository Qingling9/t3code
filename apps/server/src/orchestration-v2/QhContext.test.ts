import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import { qhInspectRecords, qhMeters, readQhContext } from "./QhContext.ts";
import { collectQhInstructions, qhPreview } from "./QhInstructions.ts";
import { qhSourceInventory } from "./QhSourceUsage.ts";
import { qhModeNote } from "./QhMode.ts";
import { QhRollout, qhCount, qhTextUnits } from "./QhRollout.ts";
import { readQhRollout } from "./QhRolloutFile.ts";

const memory = Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom);
const native = "018cc251-f400-7000-8000-000000000001";
const at = "2024-01-01T00:00:00.000Z";
function record(type: string, payload: object, timestamp = at) {
  return JSON.stringify({ type, payload, timestamp });
}
const start = record("session_meta", {
  id: native,
  base_instructions: { text: "NON_PUBLIC_INSTRUCTION" },
});
const turn = (name: string) => record("turn_context", { turn_id: name, model: "sample-model" });
const msg = (text: string, role = "user") => ({
  type: "message",
  role,
  content: [{ type: "input_text", text }],
});
const item = (payload: object, t?: string) => record("response_item", payload, t);
const point = (used: number, total = used) =>
  record("event_msg", {
    type: "token_count",
    info: {
      last_token_usage: {
        total_tokens: used,
        input_tokens: used - 3,
        output_tokens: 3,
        cached_input_tokens: 2,
      },
      total_token_usage: { total_tokens: total },
      model_context_window: 1000,
    },
  });
const call = (id: string, body: string, name = "exec") =>
  item({ type: "custom_tool_call", name, call_id: id, input: body });
const output = (id: string, text: string, t?: string) =>
  item({ type: "custom_tool_call_output", call_id: id, output: text }, t);
const entry = "---\nname: example\ndescription: Example\n---\nnot-for-the-browser";
const command = "Get-Content /my/skills/example/SKILL.md";
const row = { provider: "codex", instance: "default", native, turn: "t", run: "run" };
const parsed = (...lines: string[]) => {
  const log = new QhRollout(native);
  for (const line of [start, turn("t"), ...lines]) log.push(line);
  return log;
};

it("records the loaded large-task skill in provider context, not a quote in an answer", () => {
  const header =
    "<qh_large_task>\nLOCAL-SAMPLE\n</qh_large_task>\n以上为本次在运行端加载的 large-task 技能，只用于本次请求。";
  const ledger = parsed(
    item(msg("example\n\n<qh_large_task>\nsample\n</qh_large_task>\nuser text")),
    item(msg(header, "assistant")),
    point(40),
    item(msg(header + "\n\nUser message:\nhello")),
    point(80),
  );
  expect(ledger.tags.map((t) => t.name)).toEqual(["large-task"]);
  expect(ledger.points[0]?.data.skills).toEqual([]);
});

it("requires verifiable evidence for skill marks and records repeated reads on separate steps", () => {
  const ledger = parsed(
    item(msg("mention example/SKILL.md")),
    call("a", "Get-ChildItem /my/skills/example/SKILL.md"),
    output("a", entry),
    call("b", command),
    output("b", "Process exited with code 1\n" + entry),
    call("c", command),
    output("c", "Example not found"),
    call("d", '{"type":"file","source":"/example/SKILL.md"}', "debug"),
    output("d", entry),
    call("e", command),
    output("e", entry.replace("name: example", "name: unrelated")),
    point(16),
    call("f", command),
    output("f", entry),
    point(32),
    call("g", command),
    output("g", entry, "2024-01-01T00:01:00Z"),
    point(56),
    call("h", '{"package":"tools:demo"}', "skills__read"),
    output("h", '{"contents":"not-for-the-browser"}'),
    point(66),
    item(msg("<skill><name>native</name></skill>")),
    point(78),
  );
  expect(ledger.tags.map((t) => t.name)).toEqual(["example", "example", "tools:demo", "native"]);
  expect(ledger.points.map((p) => p.data.skills)).toEqual([
    [],
    ["example"],
    ["example"],
    ["tools:demo"],
    ["native"],
  ]);
  expect(JSON.stringify(ledger.points)).not.toContain("not-for-the-browser");
  expect(JSON.stringify(ledger.points)).not.toContain("NON_PUBLIC");
  expect(ledger.points[0]?.data.reads).toBe(2);
});
it("uses the last window rather than the cumulative total and never fabricates usage", () => {
  const ledger = parsed(
    item(msg("# AGENTS.md instructions\nRules")),
    item(msg("你好")),
    item(msg("response", "assistant")),
    item({ type: "additional_tools", tools: [{ name: "x" }] }),
    item({ type: "reasoning", text: "private" }),
    point(123, 3456),
    point(123, 3456),
    "malformed",
    record("event_msg", { type: "token_count", info: null }),
    point(80, 3536),
  );
  expect(ledger.points).toHaveLength(2);
  expect(ledger.points[0]?.data).toMatchObject({
    used: 123,
    capacity: 1000,
    previous: null,
    input: 120,
    cached: 2,
    output: 3,
  });
  expect(ledger.points[0]?.data.parts).toMatchObject({
    rules: qhTextUnits("# AGENTS.md instructions\nRules\n"),
    user: 3,
    assistant: 3,
  });
  expect(ledger.points[1]?.data).toMatchObject({ used: 80, previous: 123, incomplete: true });
  expect([null, "2", NaN, 1.2, -1, 0, 2].map(qhCount)).toEqual([
    null,
    null,
    null,
    null,
    null,
    0,
    2,
  ]);
  expect(JSON.stringify(ledger.points)).not.toContain("private");
  expect(() => new QhRollout(native).push(record("session_meta", { id: "wrong" }))).toThrow();
});

it("compares retained messages conservatively for steering, repeated prompts and missing summaries", () => {
  const plain = msg("plain"),
    repeat = msg("repeat"),
    steer = msg("steer");
  const ledger = parsed(
    item(plain),
    turn("second"),
    item(repeat),
    turn("third"),
    item(repeat),
    turn("last"),
    item(msg("first")),
    item(steer),
    point(800),
    record("compacted", {
      replacement_history: [
        plain,
        repeat,
        steer,
        { type: "compaction", encrypted_content: "opaque" },
      ],
      compaction_response_id: "r",
      latest_token_usage_record: {
        thread_id: native,
        turn_id: "last",
        response_id: "r",
        usage: { input_tokens: 805, output_tokens: 12 },
      },
    }),
    point(50, 850),
    record("compacted", {}),
    record("event_msg", { type: "context_pruned" }),
    record("event_msg", { type: "thread_rolled_back" }),
    point(39, 889),
  );
  expect(ledger.points[1]?.data).toMatchObject({
    kind: "compact",
    input: 805,
    output: 12,
    previous: 800,
    used: null,
    history: { keptRuns: ["t"], previous: 5, kept: 3, after: 3 },
  });
  expect(ledger.points[3]?.data).toMatchObject({ history: null, input: null, incomplete: true });
  expect(ledger.points.map((p) => p.data.kind)).toEqual([
    "usage",
    "compact",
    "usage",
    "compact",
    "prune",
    "rollback",
    "usage",
  ]);
  expect(ledger.points.at(-1)?.data.previous).toBeNull();
  expect(JSON.stringify(ledger.points)).not.toContain("opaque");
});

it("does not double-count provider totals, cache, overlapping intervals, or incomplete turns", () => {
  const usage = {
    usageScope: "main_agent",
    usageStatus: "complete",
    inputTokens: 100,
    outputTokens: 30,
    cachedInputTokens: 70,
    reasoningOutputTokens: 20,
    otherUsage: { inputTokens: 15, outputTokens: 2 },
  };
  const base = {
    thread: "t",
    title: "title",
    model: "a",
    start: at,
    end: "2024-01-01T00:00:01Z",
    usage: JSON.stringify(usage),
  };
  const result = qhMeters([
    base,
    base,
    { ...base, model: "b", usage: null },
    {
      ...base,
      usage: JSON.stringify({
        ...usage,
        usageStatus: "partial",
        models: ["a", "b"],
        cachedInputTokens: null,
      }),
    },
    { ...base, usage: '{"localCommand":true}' },
    { ...base, thread: "child", usage: "malformed" },
  ]);
  expect(result).toHaveLength(4);
  expect(result[0]).toMatchObject({
    runs: 2,
    input: 200,
    output: 60,
    cached: 140,
    extra: 34,
    elapsedMs: 1000,
    workMs: 2000,
  });
  expect(result[1]).toMatchObject({ missing: 1, cached: null });
  expect(result[2]).toMatchObject({ model: "a + b", partial: 1, cached: null });
  expect(result[3]).toMatchObject({ threadId: "child", missing: 1 });
});

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "qh-inspect-" });
  const dir = path.join(home, "sessions", "2024", "01", "01");
  yield* fs.makeDirectory(dir, { recursive: true });
  const file = path.join(dir, "rollout-2024-01-01T00-00-00-" + native + ".jsonl");
  const save = (lines: readonly string[], end = "\n") =>
    fs.writeFileString(file, lines.join("\n") + end);
  const read = () => Effect.promise(() => readQhRollout(home, native));
  const inspect = (
    options: { before?: number; badgesOnly?: boolean; inspectSources?: boolean } = {},
  ) => Effect.promise(() => qhInspectRecords([row], [], options, () => home, at));
  return { save, read, inspect, fs, file, home, path };
});
it.effect(
  "separates configured sources from matched prompt, hook and skill activity without commands or content",
  () =>
    Effect.gen(function* () {
      const { save, inspect } = yield* fixture;
      yield* save([
        start,
        turn("foreign"),
        item(msg("<skill><name>unrelated</name></skill>")),
        record("event_msg", { type: "hook_started", event_name: "Stop" }),
        turn("t"),
        item(
          msg("# AGENTS.md instructions for C:/private\n<INSTRUCTIONS>non-public</INSTRUCTIONS>"),
        ),
        item(msg("<developer_instructions>non-public</developer_instructions>", "developer")),
        item(msg("mention # AGENTS.md instructions and 项目.md")),
        item(msg(qhModeNote(false) + "\n\nUser message:\nhello")),
        call("a", "Get-Content -LiteralPath 'D:/private/项目.md' -Encoding utf8"),
        output("a", "Process exited with code 1"),
        call("b", "Get-Content -LiteralPath 'D:/private/项目.md' -Encoding utf8"),
        output("b", "non-public"),
        call("c", command),
        output("c", entry),
        call("d", "cat unrelated.md; echo 项目.md"),
        output("d", "non-public"),
        call("missing", "cat AGENTS.md"),
        output("missing", "File not found"),
        call("denied", "Get-Content ./项目.md"),
        output("denied", "拒绝访问。"),
        call("negative", "cat 项目.md"),
        output("negative", "Exit code: -1"),
        record("event_msg", {
          type: "hook_started",
          event_name: "pre_tool_use",
          command: "non-public",
        }),
        record("event_msg", {
          type: "hook_completed",
          event_name: "pre_tool_use",
          command: "non-public",
        }),
        record("event_msg", { type: "hook_started", turn_id: "foreign", event_name: "Stop" }),
        item(msg("<skill><name>ghp_exampleprivate</name></skill>")),
        point(65),
      ]);
      const data = yield* inspect({ badgesOnly: true, inspectSources: true });
      expect(data.marks).toHaveLength(0);
      expect(data.samples).toHaveLength(0);
      expect(data.sources?.map((x) => [x.category, x.label, x.evidence, x.count])).toEqual([
        ["md", "AGENTS.md", "included", 1],
        ["injection", "developer_instructions", "included", 1],
        ["injection", "qh-mode-off", "included", 1],
        ["md", "项目.md", "read", 1],
        ["hook", "PreToolUse", "started", 1],
        ["hook", "PreToolUse", "finished", 1],
        ["skill", "example", "read", 1],
      ]);
      expect(JSON.stringify(data)).not.toMatch(
        /non-public|unrelated|private|ghp_|Stop|not-for-the-browser/,
      );
      const inventory = qhSourceInventory(
        [
          {
            category: "hook",
            label: "token-value",
            source: "C:/private",
            text: "non-public",
            clipped: false,
          },
        ],
        [
          { name: "example", enabled: true },
          { name: "not-for-the-browser", enabled: false },
        ],
      );
      expect(inventory).toEqual([
        { category: "hook", label: "Hook" },
        { category: "skill", label: "example" },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
);
it.effect("reuses the parsed prefix, handles interrupted writes, rotation and wrong files", () =>
  Effect.gen(function* () {
    const { save, read, fs, file, home, path } = yield* fixture;
    const lines = [start, turn("t"), point(12)];
    yield* save(lines, "");
    expect((yield* read())?.ledger.points).toHaveLength(0);
    yield* fs.writeFileString(file, "\n", { flag: "a" });
    expect((yield* read())?.ledger.points).toHaveLength(1);
    expect((yield* read())?.bytes).toBe(0);
    yield* fs.writeFileString(file, point(30) + "\n", { flag: "a" });
    expect((yield* read())?.ledger.points).toHaveLength(2);
    yield* save([start, turn("t"), point(33)]);
    expect((yield* read())?.ledger.points.map((p) => p.data.used)).toEqual([33]);
    yield* save([record("session_meta", { id: "other" }), turn("t"), point(19)]);
    expect(yield* read()).toBeNull();
    yield* save(lines);
    yield* fs.link(file, path.join(home, "second"));
    expect(yield* read()).toBeNull();
    expect(yield* Effect.promise(() => readQhRollout(home, "../outside"))).toBeNull();
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("filters fork history and never pairs measurements across unrelated runs", () =>
  Effect.gen(function* () {
    const { save, inspect } = yield* fixture;
    const load = (ref: string) => [call(ref, command), output(ref, entry)];
    yield* save([
      start,
      turn("parent"),
      ...load("a"),
      point(123),
      turn("t"),
      ...load("b"),
      point(250),
      record("compacted", { replacement_history: [] }),
      point(55),
      record("compacted", { replacement_history: [] }),
      turn("unlinked"),
      point(300),
      turn("t"),
      point(301),
    ]);
    const full = yield* inspect();
    expect(full.samples.map((s) => s.used)).toEqual([250, null, 55, null, 301]);
    expect(full.samples.map((s) => s.previous)).toEqual([null, 250, 250, 55, null]);
    expect(full.samples[1]?.following).toBe(55);
    expect(full.samples[3]?.following).toBeUndefined();
    expect(full.marks).toHaveLength(1);
    expect(full.marks[0]?.runId).toBe("run");
    expect(JSON.stringify(full)).not.toContain(native);
    expect(yield* inspect({ badgesOnly: true })).toMatchObject({
      samples: [],
      marks: full.marks,
      total: 0,
    });
    yield* save([start, turn("t"), ...Array.from({ length: 266 }, (_, i) => point(10 + i))]);
    const last = yield* inspect();
    expect(last.samples).toHaveLength(240);
    expect(last.next).toBe(26);
    expect((yield* inspect({ before: 26 })).samples).toHaveLength(26);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("exposes only scoped, bounded instruction previews and never returns hook commands", () =>
  Effect.gen(function* () {
    const { fs, home, path } = yield* fixture;
    const project = path.join(home, "project");
    yield* fs.makeDirectory(project);
    yield* fs.writeFileString(
      path.join(home, "config.toml"),
      'developer_instructions = "Do this"\nnotify=["sensitive-command"]\nmodel_instructions_file="../other-file.md"\n[secrets]\napi_key="hidden-value"',
    );
    yield* fs.writeFileString(
      path.join(home, "hooks.json"),
      JSON.stringify({
        hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "sensitive-command" }] }] },
      }),
    );
    yield* fs.writeFileString(
      path.join(project, "项目.md"),
      "hello\napi_key: hidden-value\n" + "a".repeat(25100),
    );
    yield* fs.writeFileString(path.join(project, "private.md"), "hidden-value");
    yield* fs.link(path.join(project, "private.md"), path.join(project, "AGENTS.md"));
    const { entries } = yield* Effect.promise(() =>
      collectQhInstructions({ userHome: home, codexHomes: [home], workspace: project, project }),
    );
    expect(entries.map((x) => x.label)).toEqual([
      "developer_instructions",
      "model_instructions_file",
      "notify",
      "PreToolUse",
      "项目.md",
    ]);
    expect(entries.at(-1)).toMatchObject({ clipped: true });
    expect(entries.at(-1)?.text.length).toBeLessThanOrEqual(24000);
    expect(JSON.stringify(entries)).not.toMatch(/hidden-value|sensitive-command/);
    expect(
      qhPreview(
        "-----BEGIN PRIVATE KEY-----\nsecret material\n-----END PRIVATE KEY-----\nBearer private-value",
      ),
    ).not.toMatch(/material|private-value/);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "includes only live descendants with a subagent relationship, excluding forks and deleted threads",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const [id, parent, relationship] of [
        ["root", "", ""],
        ["fork", "root", "fork"],
        ["child", "root", "subagent"],
        ["descendant", "child", "subagent"],
        ["deleted", "root", "subagent"],
      ] as const) {
        const lineage = { parentThreadId: parent, relationshipToParent: relationship };
        yield* sql`INSERT INTO orchestration_v2_projection_threads
  (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
  VALUES (${id},'p',${id},'codex','full-access','default',${at},${at},${JSON.stringify({ lineage })})`;
        const usage = {
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 60,
            outputTokens: 2,
            cachedInputTokens: 3,
          },
        };
        yield* sql`INSERT INTO orchestration_v2_projection_provider_turns
    (provider_turn_id,thread_id,provider_thread_id,node_id,ordinal,status,started_at,completed_at,payload_json)
    VALUES (${id},${id},${id},'node',1,'completed',${at},${at},${JSON.stringify(usage)})`;
      }
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at=${at} WHERE thread_id='deleted'`;
      const context = yield* readQhContext(sql, { threadId: ThreadId.make("root") });
      expect(context.usage.map((x) => x.threadId).sort()).toEqual(["child", "descendant", "root"]);
      expect(context.status).toBe("unsupported");
    }).pipe(Effect.provide(memory)),
);
