import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { type EnvironmentId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  orchestrationV2SubagentDisplayStatus,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts/orchestrationV2";
import {
  BotIcon,
  FolderTreeIcon,
  FolderOpenIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GitBranchIcon,
  NetworkIcon,
  XIcon,
} from "lucide-react";
import { msg, useGT, useMessages } from "gt-react";
import { memo, useState, type ReactNode } from "react";

import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import {
  requestBackground,
  threadRequestLabel,
  ThreadRequestBadge,
} from "../components/ThreadRequestBadge";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { Toggle } from "../components/ui/toggle";
import { cn } from "../lib/utils";
import { environmentPresentations } from "../state/presentation";
import { environmentThreadShells, environmentThreadDetails } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { ModelEffortLabel } from "./ModelEffortLabel";
import { formatCustomMachineLabel } from "./DeviceCustomization";
import {
  buildHierarchyForest,
  type RelationKind,
  type HierarchyNode,
} from "./ProjectThreadHierarchy";

const RELATION_META: Record<RelationKind, { readonly label: string; readonly className: string }> =
  {
    root: {
      label: msg("主对话"),
      className: "bg-muted text-muted-foreground",
    },
    "agent-launched": {
      label: msg("AI新建"),
      className: "bg-info/15 text-info-foreground",
    },
    subagent: {
      label: msg("子代理"),
      className: "bg-info/15 text-info-foreground",
    },
    delegated: {
      label: msg("委派"),
      className: "bg-info/15 text-info-foreground",
    },
    "cross-delegated": {
      label: msg("跨机委派"),
      className: "bg-warning/15 text-warning-foreground",
    },
    fork: {
      label: msg("分支"),
      className: "bg-info/15 text-info-foreground",
    },
    "side-chat": {
      label: msg("侧栏"),
      className: "bg-info/15 text-info-foreground",
    },
    workflow: {
      label: msg("工作流"),
      className: "bg-success/15 text-success-foreground",
    },
  };

const TASK_STATUS = {
  running: msg("运行中"),
  idle: msg("空闲"),
  pending: msg("排队中"),
  waiting: msg("等待中"),
  completed: msg("已完成"),
  failed: msg("失败"),
  cancelled: msg("已取消"),
  interrupted: msg("已中断"),
};

function Branch({ children }: { readonly children: ReactNode }) {
  return (
    <li className="relative min-w-56 pl-5 pt-2 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-primary/55 last:before:hidden">
      <svg
        aria-hidden="true"
        className="absolute left-0 top-0 text-primary/75"
        width="20"
        height="31"
        viewBox="0 0 20 31"
      >
        <path
          d="M.5 0V20Q.5 26 6.5 26H18M13 21L18 26L13 30"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      </svg>
      {children}
    </li>
  );
}

export function TaskLeaf({
  task,
  via,
}: {
  readonly task: OrchestrationV2Subagent;
  readonly via: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const remote = task.remoteChild;
  const title = remote?.title || task.title || gt`子任务`;
  return (
    <Branch>
      <div className="rounded-lg border border-dashed border-border px-2 py-1.5 text-xs">
        <div className="flex items-center gap-1.5">
          <BotIcon aria-hidden className="size-3.5 shrink-0" />
          <SharedTooltipTrigger render={<span className="truncate" />} label={title}>
            {title}
          </SharedTooltipTrigger>
        </div>
        <div className="mt-1 flex flex-wrap gap-1 text-3xs text-muted-foreground">
          <span
            className={cn(
              "rounded px-1",
              RELATION_META[remote ? "cross-delegated" : "subagent"].className,
            )}
          >
            {remote ? gt`跨机委派` : gt`子代理`}
          </span>
          {remote && <span>{formatCustomMachineLabel(remote.label)}</span>}
          <ModelEffortLabel
            selection={task.modelSelection}
            model={task.model}
            executed={task.executedModel}
          />
          <span>{gt`记录 · ${{ status: m(TASK_STATUS[orchestrationV2SubagentDisplayStatus(task)]) }}`}</span>
          {remote ? (
            <Link
              to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
              params={{
                viaEnvironmentId: via,
                linkedEnvironmentId: remote.environmentId,
                linkedThreadId: remote.threadId,
              }}
              search={{}}
              className="text-primary underline underline-offset-2"
              aria-label={gt`查看关联对话 · ${{ title }}`}
            >{gt`查看关联对话`}</Link>
          ) : (
            <span>{task.childThreadId ? gt`对话未加载` : gt`无独立对话`}</span>
          )}
        </div>
      </div>
    </Branch>
  );
}

function HierarchyNodeRow({
  node,
  activeThreadId,
  activeEnvironmentId,
  envLabels,
  collapsedKeys,
  onToggleCollapse,
  onSelectThread,
}: {
  readonly node: HierarchyNode;
  readonly activeThreadId: ThreadId;
  readonly activeEnvironmentId: EnvironmentId;
  readonly envLabels: ReadonlyMap<EnvironmentId, string>;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly onToggleCollapse: (key: string) => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, relation, children, externalParentLabel } = node;
  const nodeKey = node.key;
  const childCount = children.length + node.tasks.length;
  const isCurrent = thread.id === activeThreadId && thread.environmentId === activeEnvironmentId;
  const isRunning = threadRuntimeIsActive(thread.runtime) || thread.remoteWorking === true;
  const isArchived = thread.archivedAt !== null;
  const request = isArchived ? null : resolveThreadRequest(thread);
  const [seen, setSeen] = useState(false);
  // Official shells omit idle subagents. Load a family once its root scrolls into view.
  const root = thread.lineage.rootThreadId === thread.id || externalParentLabel !== null;
  useOpenThreadFamily(
    !isArchived && root ? scopeThreadRef(thread.environmentId, thread.id) : null,
    seen || isCurrent,
  );
  const observeRoot = (element: HTMLButtonElement | null) => {
    if (!element || seen || !root || isArchived) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setSeen(true);
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  };
  const collapsed = collapsedKeys.has(nodeKey);
  const badge = RELATION_META[relation];
  const machineName = formatCustomMachineLabel(
    envLabels.get(thread.environmentId) ?? thread.environmentId,
  );

  return (
    <Branch>
      <div
        className={cn(
          "relative flex items-start gap-1 rounded-lg border px-1 py-1.5",
          isCurrent ? "border-primary/60 bg-primary/10" : "border-border bg-card hover:bg-muted/60",
          isArchived && "opacity-65",
        )}
      >
        {childCount > 0 ? (
          <button
            type="button"
            onClick={() => onToggleCollapse(nodeKey)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? gt`展开子节点` : gt`折叠子节点`}
            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-foreground hover:bg-muted"
          >
            {collapsed ? (
              <ChevronRightIcon className="size-4" />
            ) : (
              <ChevronDownIcon className="size-4" />
            )}
          </button>
        ) : (
          <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden>
            <span
              className={cn(
                "size-2 rounded-full",
                request
                  ? requestBackground[request]
                  : isRunning
                    ? "bg-success"
                    : "bg-muted-foreground/50",
              )}
            />
          </span>
        )}
        <button
          type="button"
          ref={observeRoot}
          onClick={() => onSelectThread(thread)}
          aria-current={isCurrent ? "page" : undefined}
          className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 pr-1 text-left"
        >
          <span className="flex w-full items-center gap-1 text-xs leading-5">
            <SharedTooltipTrigger
              render={
                <span className={cn("truncate", isCurrent ? "font-semibold" : "font-medium")} />
              }
              label={thread.title || gt`(无标题对话)`}
            >
              {thread.title || gt`(无标题对话)`}
            </SharedTooltipTrigger>
            {isCurrent && (
              <span className="shrink-0 text-3xs font-semibold text-primary">{gt`当前`}</span>
            )}
            {childCount > 0 && (
              <span className="ml-auto shrink-0 text-3xs text-muted-foreground">
                {gt`${{ childCount }} 子项`}
              </span>
            )}
          </span>
          <span className="flex w-full flex-wrap items-center gap-1 text-3xs leading-4 text-muted-foreground">
            <span
              className={cn(
                "inline-flex items-center gap-0.5 rounded px-1 font-medium",
                badge.className,
              )}
            >
              {relation === "fork" ? (
                <GitBranchIcon className="size-2.5" aria-hidden />
              ) : relation !== "root" ? (
                <BotIcon className="size-2.5" aria-hidden />
              ) : null}
              {m(badge.label)}
            </span>
            <span className="max-w-24 truncate">{machineName}</span>
            <ModelEffortLabel
              selection={thread.modelSelection ?? node.task?.modelSelection}
              model={node.task?.model}
              executed={node.task?.executedModel}
            />
            {request ? (
              <ThreadRequestBadge request={request} label={threadRequestLabel(gt, request)} />
            ) : (
              <span className={cn("font-medium", isRunning && "text-success-foreground")}>
                {isArchived ? gt`已归档` : isRunning ? gt`运行中` : gt`空闲`}
              </span>
            )}
          </span>
          {externalParentLabel && (
            <span className="w-full wrap-anywhere text-3xs text-muted-foreground">
              {externalParentLabel}
            </span>
          )}
        </button>
      </div>
      {childCount > 0 && !collapsed && (
        <ul className="ml-3.5">
          {children.map((child) => (
            <HierarchyNodeRow
              key={child.key}
              node={child}
              activeThreadId={activeThreadId}
              activeEnvironmentId={activeEnvironmentId}
              envLabels={envLabels}
              collapsedKeys={collapsedKeys}
              onToggleCollapse={onToggleCollapse}
              onSelectThread={onSelectThread}
            />
          ))}
          {node.tasks.map((task) => (
            <TaskLeaf key={task.id} task={task} via={thread.environmentId} />
          ))}
        </ul>
      )}
    </Branch>
  );
}

export function ProjectFilesToggleButton({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={<span className="hidden shrink-0 sm:flex" />}
      label={gt`文件夹路径与层级`}
      side="bottom"
    >
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={open}
        onPressedChange={onToggle}
        aria-label={gt`文件夹路径与层级`}
        variant="ghost"
        size="sm"
      >
        <FolderOpenIcon className="size-4" />
      </Toggle>
    </SharedTooltipTrigger>
  );
}

export const ProjectHierarchyToggleButton = memo(function ProjectHierarchyToggleButton({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label={gt`项目对话与 Agent 层级图`}
      side="bottom"
    >
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={open}
        onPressedChange={onToggle}
        aria-label={gt`项目对话与 Agent 层级图`}
        data-ql-hierarchy-toggle="1"
        variant="ghost"
        size="sm"
      >
        <NetworkIcon className="size-4" />
      </Toggle>
    </SharedTooltipTrigger>
  );
});

interface DrawerProps {
  readonly open: boolean;
  readonly onOpenFiles: () => void;
  readonly evolutionRef: (element: HTMLDivElement | null) => void;

  readonly onClose: () => void;
  readonly projectTitle: string | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectRefs?: readonly ScopedProjectRef[];
  readonly activeThreadId: ThreadId;
}

export const ProjectThreadHierarchyDrawer = memo(function ProjectThreadHierarchyDrawer(
  props: DrawerProps,
) {
  return props.open ? <OpenDrawer {...props} /> : null;
});

function OpenDrawer({
  onOpenFiles,
  evolutionRef,
  onClose,
  projectTitle,
  environmentId,
  projectId,
  projectRefs,
  activeThreadId,
}: DrawerProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set());

  const effectiveRefs = [scopeProjectRef(environmentId, projectId), ...(projectRefs ?? [])];

  const live = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const archive = useArchivedThreadSnapshots(
    showArchived ? [...new Set(effectiveRefs.map((ref) => ref.environmentId))] : [],
  );
  const allThreads = showArchived
    ? [
        ...archive.snapshots.flatMap(({ environmentId: id, snapshot }) =>
          snapshot.threads.map((shell) => presentThreadShell(id, shell)),
        ),
        ...live,
      ]
    : live;
  const active = scopeThreadRef(environmentId, activeThreadId);
  const tasks = useAtomValue(environmentThreadDetails.subagentsSourceAtom(active))?.subagents;

  const presentations = useAtomValue(environmentPresentations.presentationsAtom);

  const envLabels = new Map<EnvironmentId, string>();
  for (const [id, p] of presentations) {
    envLabels.set(id, p.entry.target.label);
  }
  const { roots: forest, count } = buildHierarchyForest(
    allThreads,
    effectiveRefs,
    active,
    tasks ?? [],
    showArchived,
  );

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
      aria-label={gt`项目对话与 Agent 层级图`}
      className={cn(
        "flex h-full w-96 max-w-full shrink-0 flex-col border-l border-border bg-background text-foreground",
        "lg:pt-(--workspace-topbar-height) max-lg:absolute max-lg:right-0 max-lg:bottom-0 max-lg:z-20 max-lg:shadow-lg",
        "max-lg:top-(--workspace-topbar-height) max-lg:h-auto",
      )}
    >
      <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <NetworkIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs font-semibold">{gt`对话与 Agent 层级`}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground tabular-nums">
            {count}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="cursor-pointer rounded px-1.5 py-0.5 text-3xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {showArchived ? gt`隐藏归档` : gt`含已归档`}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={gt`关闭层级图侧栏`}
            className="flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border/50 px-3 py-1.5 text-3xs text-muted-foreground">
        <button
          type="button"
          className="inline-flex cursor-pointer items-center gap-1 text-xs text-primary sm:hidden"
          onClick={onOpenFiles}
        >
          <FolderOpenIcon className="size-3.5" aria-hidden />
          {gt`文件夹路径与层级`}
        </button>
        <span className="hidden sm:inline">{gt`项目 → 对话 → 子节点`}</span>
        <span className="ms-auto">{gt`点击对话跳转`}</span>
      </div>

      {showArchived && (archive.error || archive.isLoading) && (
        <p role="status" className="px-3 pt-2 text-xs text-muted-foreground">
          {archive.error ?? gt`正在加载归档…`}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-3 py-3">
        <div ref={evolutionRef} className="sticky left-0 min-w-0" />
        {forest.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs text-muted-foreground">
            {gt`当前项目暂无可显示的对话节点`}
          </div>
        ) : (
          <div>
            <div className="flex items-center gap-1.5 rounded-lg bg-muted px-2 py-2 text-xs font-medium">
              <FolderTreeIcon className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{projectTitle || gt`当前项目`}</span>
            </div>
            <ul className="ml-3.5">
              {forest.map((root) => (
                <HierarchyNodeRow
                  key={root.key}
                  node={root}
                  activeThreadId={activeThreadId}
                  activeEnvironmentId={environmentId}
                  envLabels={envLabels}
                  collapsedKeys={collapsedKeys}
                  onToggleCollapse={handleToggleCollapse}
                  onSelectThread={handleSelectThread}
                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
}
