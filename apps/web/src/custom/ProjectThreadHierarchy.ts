import * as DateTime from "effect/DateTime";
import { projectKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";

export type RelationKind =
  | "root"
  | "agent-launched"
  | "subagent"
  | "delegated"
  | "cross-delegated"
  | "fork"
  | "side-chat"
  | "workflow";

export interface HierarchyNode {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly task?: OrchestrationV2Subagent | undefined;
  readonly relation: RelationKind;
  readonly children: HierarchyNode[];
  readonly tasks: OrchestrationV2Subagent[];
  externalParentLabel: string | null;
}

function parentOf(thread: EnvironmentThreadShell): ScopedThreadRef | null {
  if (thread.lineage.parentThreadId) {
    return { environmentId: thread.environmentId, threadId: thread.lineage.parentThreadId };
  }
  if (thread.delegatedFrom) return thread.delegatedFrom;
  return thread.forkedFrom?.type === "run"
    ? { environmentId: thread.environmentId, threadId: thread.forkedFrom.threadId }
    : null;
}

function relationOf(thread: EnvironmentThreadShell): RelationKind {
  if (thread.lineage.sideChat) return "side-chat";
  if (thread.lineage.workflowStep) return "workflow";
  if (thread.delegatedFrom && !thread.lineage.parentThreadId) {
    return thread.delegatedFrom.environmentId === thread.environmentId
      ? "delegated"
      : "cross-delegated";
  }
  if (thread.lineage.relationshipToParent === "subagent") return "subagent";
  if (thread.lineage.relationshipToParent === "fork" || thread.forkedFrom?.type === "run")
    return "fork";
  if (thread.lineage.parentThreadId) return "delegated";
  return thread.source.createdBy === "agent" ? "agent-launched" : "root";
}

export function buildHierarchyForest(
  threads: readonly EnvironmentThreadShell[],
  projectRefs: readonly ScopedProjectRef[],
  active: ScopedThreadRef,
  tasks: readonly OrchestrationV2Subagent[],
  showArchived: boolean,
) {
  const projects = new Set(projectRefs.map(projectKey));
  const activeKey = threadKey(active);
  const latest = new Map<string, OrchestrationV2Subagent>();
  for (const task of tasks) {
    if (task.threadId !== active.threadId) continue;
    const child =
      task.remoteChild ??
      (task.childThreadId
        ? { environmentId: active.environmentId, threadId: task.childThreadId }
        : null);
    const key = child ? threadKey(child) : task.id;
    const previous = latest.get(key);
    if (
      !previous ||
      DateTime.toEpochMillis(task.updatedAt) >= DateTime.toEpochMillis(previous.updatedAt)
    ) {
      latest.set(key, task);
    }
  }
  // A linked shell may omit delegatedFrom even though the sender knows the child.
  const resolveParent = (thread: EnvironmentThreadShell, key: string) =>
    parentOf(thread) ?? (latest.has(key) && key !== activeKey ? active : null);
  const byKey = new Map<string, EnvironmentThreadShell>();
  const descendants = new Map<string, string[]>();
  const selected = new Set<string>();
  for (const thread of threads) {
    const key = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
    byKey.set(key, thread);
    if (thread.deletedAt !== null || (!showArchived && thread.archivedAt !== null)) continue;
    if (projects.has(projectKey(thread))) selected.add(key);
    const parent = resolveParent(thread, key);
    if (!parent) continue;
    const parentKey = threadKey(parent);
    const children = descendants.get(parentKey) ?? [];
    children.push(key);
    descendants.set(parentKey, children);
  }

  // A delegated task can live under a different project on another device.
  for (const key of selected) {
    for (const child of descendants.get(key) ?? []) selected.add(child);
  }
  const nodes = new Map<string, HierarchyNode>();
  for (const key of selected) {
    const thread = byKey.get(key);
    if (thread)
      nodes.set(key, {
        key,
        thread,
        relation:
          !parentOf(thread) && latest.has(key) && key !== activeKey
            ? thread.environmentId === active.environmentId
              ? "subagent"
              : "cross-delegated"
            : relationOf(thread),
        task: latest.get(key),
        children: [],
        tasks: [],
        externalParentLabel: null,
      });
  }

  const roots: HierarchyNode[] = [];
  const parents = new Map<HierarchyNode, HierarchyNode>();
  for (const node of nodes.values()) {
    const ref = resolveParent(node.thread, node.key);
    const parent = ref && nodes.get(threadKey(ref));
    if (parent) {
      let cursor: HierarchyNode | undefined = parent;
      while (cursor && cursor !== node) cursor = parents.get(cursor);
      if (!cursor) {
        parents.set(node, parent);
        parent.children.push(node);
        continue;
      }
      node.externalParentLabel = "父子关系循环，已断开";
    } else if (ref) {
      const missing = byKey.get(threadKey(ref));
      node.externalParentLabel = missing?.archivedAt
        ? "父对话已归档"
        : node.thread.delegatedFrom?.title
          ? `由「${node.thread.delegatedFrom.title}」委派`
          : "父对话不在当前视图";
    }
    roots.push(node);
  }

  // Follow-ups share a child. Keep its newest task only when no shell is available.
  const current = nodes.get(activeKey);
  if (current) {
    for (const [key, task] of latest) {
      if (!byKey.has(key)) current.tasks.push(task);
    }
  }
  let activeRoot = current;
  while (activeRoot && parents.has(activeRoot)) activeRoot = parents.get(activeRoot);
  roots.sort(
    (a, b) =>
      Number(b === activeRoot) - Number(a === activeRoot) ||
      Date.parse(b.thread.updatedAt) - Date.parse(a.thread.updatedAt),
  );
  for (const node of nodes.values()) {
    node.children.sort((a, b) => Date.parse(a.thread.createdAt) - Date.parse(b.thread.createdAt));
  }
  return { roots, count: nodes.size + (current?.tasks.length ?? 0) };
}
