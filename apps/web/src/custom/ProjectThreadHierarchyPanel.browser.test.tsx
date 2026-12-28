import "~/index.css";
import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import { TaskLeaf } from "./ProjectThreadHierarchyPanel";
import { render } from "../../test/render";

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

it("uses the official linked-thread reader without requesting auto-pairing", async () => {
  const child = {
    ...task("review"),
    modelSelection: {
      instanceId: root.providerInstanceId,
      model: "demo-1",
      options: [{ id: "reasoningEffort", value: "persistent" }],
    },
  };
  await using ui = await render(
    <ul>
      <TaskLeaf via={active.environmentId} task={child} />
    </ul>,
  );
  const link = ui.getByRole("link", { name: /查看关联对话/ });
  await expect.element(link).toBeVisible();
  await expect.element(ui.getByText("demo-1")).toBeVisible();
  await expect.element(ui.getByText(/Persistent/)).toBeVisible();
  const url = new URL(link.element().getAttribute("href")!, window.location.origin);
  expect(url.pathname).toBe(`/linked/${active.environmentId}/laptop/remote-child`);
  expect(url.searchParams.has("connect")).toBe(false);
  const { remoteChild: _remote, ...localTask } = child;
  await ui.rerender(
    <ul>
      <TaskLeaf via={active.environmentId} task={{ ...localTask, executedModel: "demo-2" }} />
    </ul>,
  );
  await expect.element(ui.getByText("无独立对话")).toBeVisible();
  expect(ui.container.querySelector("a")).toBeNull();
  await expect.element(ui.getByText("demo-2")).toBeVisible();
  expect(ui.container.textContent).not.toContain("Persistent");
});
