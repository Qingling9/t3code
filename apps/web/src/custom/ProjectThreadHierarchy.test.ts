import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import { buildHierarchyForest } from "./ProjectThreadHierarchy";

const root = makeThreadFixture();
const active = { environmentId: root.environmentId, threadId: root.id };
const remote = makeThreadFixture({
  environmentId: EnvironmentId.make("laptop"),
  projectId: ProjectId.make("other"),
  id: ThreadId.make("remote-child"),
  delegatedFrom: { ...active, title: root.title },
});

function task(id: string): OrchestrationV2Subagent {
  return {
    id: NodeId.make(id),
    threadId: root.id,
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: root.providerInstanceId,
    providerThreadId: null,
    childThreadId: null,
    remoteChild: { environmentId: remote.environmentId, threadId: remote.id, label: "laptop" },
    nativeTaskRef: null,
    prompt: "",
    title: id,
    model: null,
    status: "completed",
    result: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
  };
}

it("attaches delegated descendants across environments without pulling in unrelated threads", () => {
  const localTwin = makeThreadFixture({ id: remote.id });
  const other = makeThreadFixture({ environmentId: remote.environmentId, id: root.id });
  const grandchild = makeThreadFixture({
    environmentId: remote.environmentId,
    projectId: remote.projectId,
    id: ThreadId.make("grandchild"),
    lineage: {
      rootThreadId: remote.id,
      parentThreadId: remote.id,
      relationshipToParent: "subagent",
    },
  });
  const { roots, count } = buildHierarchyForest(
    [grandchild, localTwin, other, remote, root],
    [root],
    active,
    [task("one")],
    false,
  );
  expect(count).toBe(4);
  expect(roots.map((node) => node.thread.id)).toEqual([root.id, localTwin.id]);
  expect(roots[0]?.tasks).toHaveLength(0);
  expect(roots[0]?.children[0]?.relation).toBe("cross-delegated");
  expect(roots[0]?.children[0]?.children[0]?.thread).toBe(grandchild);
});

it("keeps the newest remote task without a shell and respects archived shells", () => {
  const tasks = [task("one"), task("two")];
  expect(buildHierarchyForest([root], [root], active, tasks, false).roots[0]?.tasks).toEqual([
    tasks[1],
  ]);
  const threads = [root, { ...remote, archivedAt: "2026-12-01T00:00:00Z" }];
  expect(buildHierarchyForest(threads, [root], active, tasks, false).count).toBe(1);
  expect(buildHierarchyForest(threads, [root], active, tasks, true).count).toBe(2);
});

it("does not invent parents in another environment or recurse through cycles", () => {
  const first = {
    ...root,
    lineage: {
      ...root.lineage,
      parentThreadId: remote.id,
      relationshipToParent: "subagent" as const,
    },
  };
  const orphan = buildHierarchyForest(
    [first, { ...remote, delegatedFrom: null }],
    [root, remote],
    active,
    [],
    false,
  );
  expect(orphan.roots).toHaveLength(2);
  const second = { ...remote, environmentId: root.environmentId, projectId: root.projectId };
  const cycle = buildHierarchyForest([first, second], [root], active, [], false);
  expect(cycle.roots).toHaveLength(1);
  expect(cycle.roots[0]?.children).toHaveLength(1);
  expect(cycle.roots[0]?.children[0]?.children).toHaveLength(0);
});

it("uses the sender's child reference when a linked server omits delegatedFrom", () => {
  const child = { ...remote, delegatedFrom: null };
  const { roots } = buildHierarchyForest([root, child], [root], active, [task("one")], false);
  expect(roots[0]?.children[0]?.thread).toBe(child);
  expect(roots[0]?.children[0]?.relation).toBe("cross-delegated");
  expect(roots[0]?.tasks).toHaveLength(0);
});
