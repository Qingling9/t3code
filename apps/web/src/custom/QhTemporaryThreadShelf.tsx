import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import {
  ArchiveRestoreIcon,
  BotIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  TimerIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { ThreadRequestBadge, threadRequestLabel } from "../components/ThreadRequestBadge";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { contextMenuSourceOf } from "../contextMenuSource";
import type { useThreadActions } from "../hooks/useThreadActions";
import {
  refreshArchivedThreadsForEnvironment,
  useArchivedThreadSnapshots,
} from "../lib/archivedThreadsState";
import { cn } from "../lib/utils";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../state/session";
import { QhTemporaryThreadControl } from "./QhTemporaryThreadControl";
import { temporaryRows } from "./qhTemporaryThreadList";

interface Props {
  readonly visible: boolean;
  readonly drafts: { readonly count: number; readonly content: ReactNode } | null;
  readonly active: readonly EnvironmentThreadShell[];
  readonly automatic: readonly EnvironmentThreadShell[];
  readonly environmentIds: readonly EnvironmentId[];
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly projectScope: ReadonlySet<string> | null;
  readonly routeKey: string | null;
  readonly onOpen: (target: ScopedThreadRef) => void;
  readonly onRestore: ReturnType<typeof useThreadActions>["unarchiveThread"];
  readonly onMenu: (
    target: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
    fromSearch: boolean,
  ) => void;
  readonly children?: ReactNode;
}

export function QhTemporaryThreadShelf(props: Props) {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const capable = props.environmentIds
    .filter((id) => configs.get(id)?.qhTemporaryThreads === true)
    .map((environmentId) => ({ environmentId }));
  const readable = useEnvironmentsWithScope(capable, AuthOrchestrationReadScope);
  const operable = useEnvironmentsWithScope(capable, AuthOrchestrationOperateScope);
  // The same compact, tag-filtered archive query as Settings. The shell invalidates it on change.
  const archive = useArchivedThreadSnapshots([...readable]);
  const rows = temporaryRows(props.active, archive.snapshots, readable, props.projectScope);
  if (!props.visible) return null;
  if (rows.length + (props.drafts?.count ?? 0) + props.automatic.length === 0) {
    return props.children ?? null;
  }
  return (
    <>
      <ThreadShelf {...props} rows={rows} operable={operable} kind="temporary" />
      <ThreadShelf
        {...props}
        rows={props.automatic}
        operable={operable}
        kind="automatic"
        drafts={null}
      />
    </>
  );
}

function ThreadShelf({
  rows,
  operable,
  kind,
  ...props
}: Props & {
  rows: readonly EnvironmentThreadShell[];
  operable: ReadonlySet<EnvironmentId>;
  kind: "automatic" | "temporary";
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const count = rows.length + (props.drafts?.count ?? 0);
  if (count === 0) return null;
  const automatic = kind === "automatic";
  const Icon = automatic ? BotIcon : TimerIcon;
  const pending = new Map<NonNullable<ReturnType<typeof resolveThreadRequest>>, number>();
  let working = 0;
  for (const thread of rows) {
    const request = resolveThreadRequest(thread);
    if (request) pending.set(request, (pending.get(request) ?? 0) + 1);
    else if (isThreadWorking(thread)) working++;
  }
  const restore = async (target: ScopedThreadRef) => {
    if (
      restoring !== null ||
      !readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setRestoring(scopedThreadKey(target));
    try {
      const result = await props.onRestore(target, { navigate: true });
      if (result._tag === "Failure")
        toastManager.add({ type: "error", title: gt`Failed to unarchive thread` });
    } finally {
      setRestoring(null);
    }
  };
  const workingLabel = gt({ context: "thread status" })`Working`;
  return (
    <div
      className="mb-1 min-w-0"
      data-qh-temporary-threads={automatic ? undefined : ""}
      data-qh-automatic-threads={automatic ? "" : undefined}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex h-8 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3 shrink-0 rtl:rotate-180", expanded && "rotate-90 rtl:rotate-90")}
        />
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">
          {automatic ? gt`Automatically created` : gt`Temporary threads`}
        </span>
        <span className="tabular-nums">{count}</span>
        <span className="ms-auto" />
        {working > 0 && (
          <span className="flex shrink-0 items-center gap-1 text-info-foreground tabular-nums">
            <LoaderCircleIcon aria-hidden className="size-3 motion-safe:animate-spin" />
            <span className="sr-only">{workingLabel}</span>
            {working}
          </span>
        )}
        {[...pending].map(([request, count]) => (
          <span
            key={request}
            className="flex shrink-0 items-center gap-1 font-semibold tabular-nums"
          >
            <ThreadRequestBadge compact request={request} label={threadRequestLabel(gt, request)} />
            {count}
          </span>
        ))}
      </button>
      {expanded && (
        <ul className="min-w-0 space-y-0.5">
          {props.drafts?.content}
          {rows.map((thread) => {
            const target = scopeThreadRef(thread.environmentId, thread.id);
            const key = scopedThreadKey(target);
            const archived = thread.archivedAt !== null;
            const canRestore = operable.has(thread.environmentId);
            const request = resolveThreadRequest(thread);
            const project = props.projectNames.get(`${thread.environmentId}:${thread.projectId}`);
            const device =
              props.environmentLabels.get(thread.environmentId) ?? thread.environmentId;
            const from = thread.delegatedFrom?.environmentId;
            const origin =
              from && from !== thread.environmentId ? props.environmentLabels.get(from) : null;
            const label = archived ? gt`Restore and open` : thread.title;
            return (
              <li
                key={key}
                className={cn(
                  "flex min-w-0 items-center gap-1 rounded-md pe-1 hover:bg-sidebar-row-hover",
                  props.routeKey === key && "bg-sidebar-row-active",
                )}
              >
                <SharedTooltipTrigger
                  label={archived && canRestore ? `${label} · ${thread.title}` : thread.title}
                  render={
                    <button
                      type="button"
                      aria-current={props.routeKey === key ? "page" : undefined}
                      className="min-w-0 flex-1 cursor-pointer py-1.5 ps-6 text-start disabled:cursor-default"
                      disabled={archived && (!canRestore || restoring !== null)}
                      onClick={() => (archived ? void restore(target) : props.onOpen(target))}
                      onContextMenu={
                        archived
                          ? undefined
                          : (event) => {
                              event.preventDefault();
                              props.onMenu(
                                target,
                                { x: event.clientX, y: event.clientY },
                                contextMenuSourceOf(event),
                                true,
                              );
                            }
                      }
                    />
                  }
                >
                  <span
                    dir="auto"
                    className="block truncate text-sm leading-5 text-sidebar-foreground"
                  >
                    {thread.title}
                  </span>
                  <span className="flex min-w-0 items-center gap-1 text-2xs leading-4 text-sidebar-muted-foreground">
                    {archived && (
                      <span className="shrink-0 text-warning-foreground">{gt`Archived`} ·</span>
                    )}
                    <span className="truncate">
                      {origin ? `${origin} → ${device}` : device}
                      {project ? ` · ${project}` : null}
                    </span>
                  </span>
                </SharedTooltipTrigger>
                {request ? (
                  <ThreadRequestBadge request={request} label={threadRequestLabel(gt, request)} />
                ) : isThreadWorking(thread) ? (
                  <span className="pe-1 text-2xs text-info-foreground">{workingLabel}</span>
                ) : null}
                {archived && canRestore && (
                  <>
                    <SharedTooltipTrigger
                      label={label}
                      render={
                        <button
                          type="button"
                          aria-label={`${label} · ${thread.title}`}
                          disabled={restoring !== null}
                          onClick={() => void restore(target)}
                          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-sidebar-muted-foreground hover:bg-sidebar-row-active hover:text-sidebar-foreground"
                        />
                      }
                    >
                      <ArchiveRestoreIcon className="size-3.5" aria-hidden />
                    </SharedTooltipTrigger>
                    <QhTemporaryThreadControl
                      threadRef={target}
                      temporary
                      disabled={restoring === key}
                      archiveRow={{
                        title: thread.title,
                        refresh: () => refreshArchivedThreadsForEnvironment(thread.environmentId),
                      }}
                    />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
