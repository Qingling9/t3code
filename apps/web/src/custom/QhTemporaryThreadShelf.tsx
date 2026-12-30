import { isAutomaticallyCreatedThread } from "@t3tools/client-runtime/state/thread-list";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { RelativeTimeLabel } from "../components/sidebar/SidebarThreadRow";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import { ArchiveRestoreIcon, BotIcon, TimerIcon, LoaderCircleIcon } from "lucide-react";
import { qhDeletedThreadsRead } from "../state/orchestration";
import { useAtomCommand } from "../state/use-atom-command";
import { qhNoteThreadIds, writeQhNote } from "./qhThreadNotes";
import { useEffect, useState, type ReactNode } from "react";

import { ThreadRequestBadge, threadRequestLabel } from "../components/ThreadRequestBadge";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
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
import { QhReadToggle } from "./QhSidebarRead";
import { temporaryRows } from "./qhTemporaryThreadList";

interface Props {
  readonly alignBottom: boolean;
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
  const checkDeleted = useAtomCommand(qhDeletedThreadsRead, { reportFailure: false });
  // Archiving removes a row too. Only confirmed tombstones may remove local notes.
  // Use the existing archive refresh, not a timer or one call per conversation.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile device-only storage with host-confirmed deletions after archive refreshes.
  useEffect(() => {
    if (archive.isLoading || archive.error) return;
    const controller = new AbortController();
    for (const { environmentId } of archive.snapshots) {
      if (!configs.get(environmentId)?.qhNoteCleanup || !operable.has(environmentId)) continue;
      const ids = qhNoteThreadIds(environmentId);
      if (!ids.length) continue;
      void (async () => {
        for (let i = 0; i < ids.length && !controller.signal.aborted; i += 128) {
          const group = ids.slice(i, i + 128);
          const result = await checkDeleted(
            { environmentId, input: { ids: group } },
            { signal: controller.signal },
          );
          if (controller.signal.aborted || result._tag !== "Success") return;
          for (const id of result.value) {
            if (group.includes(id))
              writeQhNote(scopedThreadKey(scopeThreadRef(environmentId, id)), "");
          }
        }
      })();
    }
    return () => controller.abort();
  }, [archive.snapshots, archive.error, archive.isLoading, configs, operable, checkDeleted]);
  const rows = temporaryRows(props.active, archive.snapshots, readable, props.projectScope);
  const empty = rows.length + (props.drafts?.count ?? 0) + props.automatic.length === 0;
  if (empty) {
    return (
      <>
        {props.children ? <li role="presentation">{props.children}</li> : null}
        {props.alignBottom ? <li role="presentation" aria-hidden className="mt-auto h-0" /> : null}
      </>
    );
  }
  return (
    <li
      role="presentation"
      data-qh-shelves=""
      className={cn("mx-0.5 min-w-0", props.alignBottom && "mt-auto")}
    >
      <ThreadShelf {...props} rows={rows} operable={operable} kind="temporary" />
      <ThreadShelf
        {...props}
        rows={props.automatic}
        operable={operable}
        kind="automatic"
        drafts={null}
      />
    </li>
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
  const pending = new Map<NonNullable<ReturnType<typeof resolveThreadRequest>>, number>();
  let working = 0;
  for (const thread of rows) {
    // Keep the collection count, without a second alert alongside the parent.
    if (automatic || isAutomaticallyCreatedThread(thread)) continue;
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
      className="min-w-0"
      data-qh-temporary-threads={automatic ? undefined : ""}
      data-qh-automatic-threads={automatic ? "" : undefined}
    >
      <CollapsibleSectionHeader
        expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        accessory={
          <>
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
                <ThreadRequestBadge
                  compact
                  request={request}
                  label={threadRequestLabel(gt, request)}
                />
                {count}
              </span>
            ))}
            <span className="font-normal tabular-nums">{count}</span>
          </>
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          {automatic ? (
            <BotIcon className="size-4 shrink-0" aria-hidden />
          ) : (
            <TimerIcon className="size-4 shrink-0" aria-hidden />
          )}
          <span className="truncate">
            {automatic ? gt`Automatically created` : gt`Temporary threads`}
          </span>
        </span>
      </CollapsibleSectionHeader>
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
                {!archived && <QhReadToggle thread={thread} />}
                <SharedTooltipTrigger
                  label={archived && canRestore ? `${label} · ${thread.title}` : thread.title}
                  render={
                    <button
                      type="button"
                      aria-current={props.routeKey === key ? "page" : undefined}
                      className="min-w-0 flex-1 cursor-pointer py-1 ps-6 text-start disabled:cursor-default"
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
                ) : !archived ? (
                  <span
                    data-qh-activity-time=""
                    className="shrink-0 pe-1 text-xs text-sidebar-muted-foreground tabular-nums"
                  >
                    <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
                  </span>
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
