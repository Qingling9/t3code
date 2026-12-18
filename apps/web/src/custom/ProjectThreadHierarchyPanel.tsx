import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ScopedProjectRef, ThreadId } from "@t3tools/contracts";
import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GitBranchIcon,
  NetworkIcon,
  XIcon,
} from "lucide-react";
import { memo, useMemo, useState } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Toggle } from "../components/ui/toggle";
import { cn } from "../lib/utils";
import { environmentPresentations } from "../state/presentation";
import { environmentThreadShells } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatCustomMachineLabel } from "./DeviceCustomization";

type RelationKind =
  | "root"
  | "agent-launched"
  | "subagent"
  | "delegated"
  | "cross-delegated"
  | "fork"
  | "side-chat"
  | "workflow";

interface HierarchyNode {
  readonly thread: EnvironmentThreadShell;
  readonly relation: RelationKind;
  readonly externalParentLabel: string | null;
  readonly children: HierarchyNode[];
}

const RELATION_META: Record<
  RelationKind,
  { readonly label: string; readonly className: string }
> = {
  root: {
    label: "主对话",
    className: "bg-muted text-muted-foreground",
  },
  "agent-launched": {
    label: "AI新建",
    className: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  },
  subagent: {
    label: "子代理",
    className: "bg-teal-500/15 text-teal-600 dark:text-teal-400",
  },
  delegated: {
    label: "委派",
    className: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  },
  "cross-delegated": {
    label: "跨机委派",
    className: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  fork: {
    label: "分支",
    className: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
  },
  "side-chat": {
    label: "侧栏",
    className: "bg-slate-500/15 text-slate-600 dark:text-slate-400",
  },
  workflow: {
    label: "工作流",
    className: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
};

function shortModelLabel(model: string | null | undefined): string {
  if (!model) return "";
  return model
    .replace(/^claude-/, "")
    .replace(/^gemini-/, "g-")
    .replace(/^gpt-/, "gpt-");
}

function buildHierarchyForest(threads: readonly EnvironmentThreadShell[]): readonly HierarchyNode[] {
  const byScopedKey = new Map<string, HierarchyNode>();
  const byThreadId = new Map<string, HierarchyNode>();

  const scopedKeyOf = (envId: EnvironmentId, id: ThreadId) => `${envId}:${id}`;

  for (const thread of threads) {
    const relation: RelationKind = thread.lineage.sideChat
      ? "side-chat"
      : thread.lineage.workflowStep
        ? "workflow"
        : thread.delegatedFrom
          ? thread.delegatedFrom.environmentId !== thread.environmentId
            ? "cross-delegated"
            : "delegated"
          : thread.lineage.relationshipToParent === "subagent"
            ? "subagent"
            : thread.lineage.relationshipToParent === "fork" || thread.forkedFrom?.type === "run"
              ? "fork"
              : thread.source.createdBy === "agent"
                ? "agent-launched"
                : "root";

    const node: HierarchyNode = {
      thread,
      relation,
      externalParentLabel: null,
      children: [],
    };
    byScopedKey.set(scopedKeyOf(thread.environmentId, thread.id), node);
    if (!byThreadId.has(thread.id)) {
      byThreadId.set(thread.id, node);
    }
  }

  const roots: HierarchyNode[] = [];
  const parentByNode = new Map<HierarchyNode, HierarchyNode>();

  for (const node of byScopedKey.values()) {
    const { thread } = node;
    let parent: HierarchyNode | undefined;
    let externalParentLabel: string | null = null;

    if (thread.lineage.parentThreadId) {
      parent =
        byScopedKey.get(scopedKeyOf(thread.environmentId, thread.lineage.parentThreadId)) ??
        byThreadId.get(thread.lineage.parentThreadId);
    }
    if (!parent && thread.delegatedFrom) {
      parent =
        byScopedKey.get(
          scopedKeyOf(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId),
        ) ?? byThreadId.get(thread.delegatedFrom.threadId);
      if (!parent && thread.delegatedFrom.title) {
        externalParentLabel = `由「${thread.delegatedFrom.title}」委派`;
      }
    }
    if (!parent && thread.forkedFrom?.type === "run") {
      parent =
        byScopedKey.get(scopedKeyOf(thread.environmentId, thread.forkedFrom.threadId)) ??
        byThreadId.get(thread.forkedFrom.threadId);
    }

    if (parent && parent !== node) {
      let cursor: HierarchyNode | undefined = parent;
      let hasCycle = false;
      const visited = new Set<HierarchyNode>([node]);
      while (cursor) {
        if (visited.has(cursor)) {
          hasCycle = true;
          break;
        }
        visited.add(cursor);
        cursor = parentByNode.get(cursor);
      }
      if (!hasCycle) {
        parent.children.push(node);
        parentByNode.set(node, parent);
        continue;
      }
    }

    if (externalParentLabel) {
      roots.push({ ...node, externalParentLabel });
    } else {
      roots.push(node);
    }
  }

  const sortChildren = (nodes: HierarchyNode[]) => {
    nodes.sort((a, b) => Date.parse(a.thread.createdAt) - Date.parse(b.thread.createdAt));
    for (const child of nodes) {
      sortChildren(child.children);
    }
  };

  roots.sort((a, b) => Date.parse(b.thread.updatedAt) - Date.parse(a.thread.updatedAt));
  for (const root of roots) {
    sortChildren(root.children);
  }
  return roots;
}

function HierarchyNodeRow({
  node,
  depth,
  activeThreadId,
  activeEnvironmentId,
  envLabels,
  collapsedKeys,
  onToggleCollapse,
  onSelectThread,
}: {
  readonly node: HierarchyNode;
  readonly depth: number;
  readonly activeThreadId: ThreadId;
  readonly activeEnvironmentId: EnvironmentId;
  readonly envLabels: ReadonlyMap<EnvironmentId, string>;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly onToggleCollapse: (key: string) => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const { thread, relation, children, externalParentLabel } = node;
  const nodeKey = `${thread.environmentId}:${thread.id}`;
  const isCurrent =
    thread.id === activeThreadId && thread.environmentId === activeEnvironmentId;
  const isRunning = threadRuntimeIsActive(thread.runtime) || thread.remoteWorking === true;
  const isWaiting = thread.hasPendingApprovals || thread.hasPendingUserInput;
  const isArchived = thread.archivedAt !== null;
  const collapsed = collapsedKeys.has(nodeKey);
  const badge = RELATION_META[relation];
  const machineName = formatCustomMachineLabel(
    envLabels.get(thread.environmentId) ?? thread.environmentId,
  );
  const modelText = shortModelLabel(thread.modelSelection?.model);

  return (
    <div className="min-w-0">
      <div
        className={cn(
          "group relative flex items-start gap-1 rounded-md px-1.5 py-1.5 transition-colors",
          isCurrent
            ? "bg-accent text-foreground ring-1 ring-primary/35"
            : "hover:bg-muted/60 text-foreground/90",
          isArchived && "opacity-60",
        )}
        style={{ marginLeft: depth > 0 ? Math.min(depth, 5) * 14 : 0 }}
      >
        {depth > 0 ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-2.5 top-3.5 h-px w-2.5 bg-border"
          />
        ) : null}

        {children.length > 0 ? (
          <button
            type="button"
            onClick={() => onToggleCollapse(nodeKey)}
            aria-label={collapsed ? "展开子节点" : "折叠子节点"}
            className="mt-0.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {collapsed ? (
              <ChevronRightIcon className="size-3" />
            ) : (
              <ChevronDownIcon className="size-3" />
            )}
          </button>
        ) : (
          <span className="mt-1.5 flex size-4 shrink-0 items-center justify-center">
            <span
              className="size-1.5 rounded-full"
              style={{
                backgroundColor: isRunning
                  ? "#10b981"
                  : isWaiting
                    ? "#f59e0b"
                    : "color-mix(in srgb, currentColor 32%, transparent)",
              }}
            />
          </span>
        )}

        <button
          type="button"
          onClick={() => onSelectThread(thread)}
          className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {children.length > 0 ? (
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{
                  backgroundColor: isRunning
                    ? "#10b981"
                    : isWaiting
                      ? "#f59e0b"
                      : "color-mix(in srgb, currentColor 32%, transparent)",
                }}
              />
            ) : null}
            <span
              className={cn(
                "truncate text-xs leading-snug",
                isCurrent ? "font-semibold" : "font-medium",
              )}
              title={thread.title || "(无标题对话)"}
            >
              {thread.title || "(无标题对话)"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px] leading-none">
            <span className={cn("inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-medium", badge.className)}>
              {relation === "fork" ? (
                <GitBranchIcon className="size-2.5" aria-hidden />
              ) : relation === "subagent" || relation === "delegated" || relation === "cross-delegated" || relation === "agent-launched" ? (
                <BotIcon className="size-2.5" aria-hidden />
              ) : null}
              {badge.label}
            </span>
            {modelText ? (
              <span className="max-w-28 truncate rounded bg-muted/70 px-1 py-0.5 text-muted-foreground">
                {modelText}
              </span>
            ) : null}
            <span className="rounded bg-muted/50 px-1 py-0.5 text-muted-foreground">
              {machineName}
            </span>
            {children.length > 0 ? (
              <span className="text-muted-foreground/80">· {children.length} 子项</span>
            ) : null}
            {isRunning ? (
              <span className="font-medium text-emerald-600 dark:text-emerald-400">运行中</span>
            ) : isWaiting ? (
              <span className="font-medium text-amber-600 dark:text-amber-400">待确认</span>
            ) : null}
          </div>

          {externalParentLabel ? (
            <div className="truncate text-[10px] text-muted-foreground/80">
              {externalParentLabel}
            </div>
          ) : null}
        </button>
      </div>

      {children.length > 0 && !collapsed ? (
        <div
          className="relative flex flex-col gap-0.5 pt-0.5"
          style={{
            borderLeft: "1px solid color-mix(in srgb, var(--border) 70%, transparent)",
            marginLeft: Math.min(depth, 5) * 14 + 9,
            paddingLeft: 4,
          }}
        >
          {children.map((child) => (
            <HierarchyNodeRow
              key={`${child.thread.environmentId}:${child.thread.id}`}
              node={child}
              depth={depth + 1}
              activeThreadId={activeThreadId}
              activeEnvironmentId={activeEnvironmentId}
              envLabels={envLabels}
              collapsedKeys={collapsedKeys}
              onToggleCollapse={onToggleCollapse}
              onSelectThread={onSelectThread}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export const ProjectHierarchyToggleButton = memo(function ProjectHierarchyToggleButton({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label="项目对话与 Agent 层级图"
      side="bottom"
    >
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={open}
        onPressedChange={onToggle}
        aria-label="项目对话与 Agent 层级图"
        data-ql-hierarchy-toggle="1"
        variant="ghost"
        size="sm"
      >
        <NetworkIcon className="size-4" />
      </Toggle>
    </SharedTooltipTrigger>
  );
});

export const ProjectThreadHierarchyDrawer = memo(function ProjectThreadHierarchyDrawer({
  open,
  onClose,
  projectTitle,
  environmentId,
  projectId,
  projectRefs,
  activeThreadId,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly projectTitle: string | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectRefs?: readonly ScopedProjectRef[];
  readonly activeThreadId: ThreadId;
}) {
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set());

  const effectiveRefs = useMemo<readonly ScopedProjectRef[]>(
    () =>
      projectRefs && projectRefs.length > 0
        ? projectRefs
        : [scopeProjectRef(environmentId, projectId)],
    [environmentId, projectId, projectRefs],
  );

  const threadsAtom = useMemo(
    () => environmentThreadShells.threadShellsForProjectRefsAtom(effectiveRefs),
    [effectiveRefs],
  );
  const allThreads = useAtomValue(threadsAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);

  const envLabels = useMemo(() => {
    const map = new Map<EnvironmentId, string>();
    for (const [id, p] of presentations) {
      map.set(id, p.entry.target.label);
    }
    return map;
  }, [presentations]);

  const visibleThreads = useMemo(
    () => (showArchived ? allThreads : allThreads.filter((t) => t.archivedAt === null)),
    [allThreads, showArchived],
  );

  const forest = useMemo(() => buildHierarchyForest(visibleThreads), [visibleThreads]);

  if (!open) return null;

  const handleToggleCollapse = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectThread = (thread: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  return (
    <aside
      data-ql-hierarchy-panel="1"
      aria-label="项目对话与 Agent 层级图"
      className="flex h-full w-80 shrink-0 flex-col border-l border-border bg-background/95 text-foreground"
    >
      <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <NetworkIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs font-semibold">
            {projectTitle ? `${projectTitle} · 层级图` : "对话与 Agent 层级"}
          </span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums">
            {visibleThreads.length}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {showArchived ? "隐藏归档" : "含已归档"}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭层级图侧栏"
            className="flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border/50 px-3 py-1.5 text-[10px] text-muted-foreground">
        <span>同级 = 并列</span>
        <span>缩进 = 父子 / 委派 / 分支</span>
        <span className="ms-auto">点击节点跳转</span>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {forest.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs text-muted-foreground">
            当前项目暂无可显示的对话节点
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {forest.map((root) => (
              <HierarchyNodeRow
                key={`${root.thread.environmentId}:${root.thread.id}`}
                node={root}
                depth={0}
                activeThreadId={activeThreadId}
                activeEnvironmentId={environmentId}
                envLabels={envLabels}
                collapsedKeys={collapsedKeys}
                onToggleCollapse={handleToggleCollapse}
                onSelectThread={handleSelectThread}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
});
