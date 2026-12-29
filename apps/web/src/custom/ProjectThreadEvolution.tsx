import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, HistoryIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { MessagesTimelineRow } from "../components/chat/MessagesTimeline.logic";
import {
  type TimelineMinimapItem,
  resolveTimelineMinimapPreview,
} from "../components/chat/timelineMinimapItems";
import { Button } from "../components/ui/button";
import { useClientSettings } from "../hooks/useSettings";
import type { ThreadHistoryMeta } from "@t3tools/client-runtime/state/threads";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { QhTitleHistory } from "./QhTitleHistory";
import { formatShortTimestamp } from "../timestampFormat";

export interface EvolutionTarget {
  readonly host: HTMLDivElement;
  readonly title: string;
  readonly titleFocus: boolean;
  readonly contextFocus?: import("./QhMonitor").QhContextState | undefined;
  readonly thread: ScopedThreadRef | null;
  readonly runs: ReadonlyArray<
    Pick<
      OrchestrationV2Run,
      | "id"
      | "status"
      | "userMessageId"
      | "restartContinuationOfRunId"
      | "manualContinuationOfRunId"
      | "usageLimitContinuationOfRunId"
      | "delegatedTaskId"
    >
  >;
  readonly history: ThreadHistoryMeta;
  readonly loading: boolean;
  readonly loadError?: string | undefined;
  readonly onNavigate: () => void;
}

export interface EvolutionProps {
  readonly target: EvolutionTarget;
  readonly rows: readonly MessagesTimelineRow[];
  readonly items: readonly TimelineMinimapItem[];
  readonly onSelect: (item: TimelineMinimapItem) => void;
}

export function ProjectThreadEvolution(props: EvolutionProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const {
    target: { thread, runs, loading, loadError, history },
  } = props;
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const candidates = runs.filter(
    (run) =>
      run.status !== "rolled_back" &&
      run.status !== "queued" &&
      !run.restartContinuationOfRunId &&
      !run.manualContinuationOfRunId &&
      !run.usageLimitContinuationOfRunId &&
      !run.delegatedTaskId,
  );
  const middle = candidates.length > 2 ? candidates[Math.floor(candidates.length / 2)] : undefined;
  const gap = history.gaps?.at(-1);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel the opening-page jump before the host switches to another thread or environment.
  useLayoutEffect(() => () => request.current?.abort(), []);
  const loadOverview = async () => {
    if (!thread || history.loading || loading || loadError || (!history.hasMoreHistory && !gap))
      return;
    const { environmentId, threadId } = thread;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    if (history.hasMoreHistory) {
      const result = await load(
        { environmentId, input: { threadId, throughStart: true } },
        { signal },
      );
      if (signal.aborted || result._tag === "Failure" || result.value._tag !== "loaded") return;
    }
    // A jump inserts the page around this turn and leaves gaps for the timeline to fill.
    if (middle) {
      await load(
        {
          environmentId,
          input: {
            threadId,
            throughEntryId: middle.userMessageId,
            runId: middle.id,
            detach: true,
          },
        },
        { signal },
      );
    }
  };
  return (
    <>
      {thread && (
        <QhTitleHistory
          key={props.target.titleFocus ? "titles" : "tree"}
          thread={thread}
          {...props}
        />
      )}
      <section className="mb-3 rounded-lg border border-border bg-card text-xs" data-qh-evolution>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            if (expanded) request.current?.abort();
            else void loadOverview();
            setExpanded(!expanded);
          }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium hover:bg-muted/50"
        >
          <HistoryIcon className="size-3.5 text-primary" aria-hidden />
          {gt`当前对话演变`}
          {expanded ? (
            <ChevronDownIcon className="ms-auto size-4" />
          ) : (
            <ChevronRightIcon className="ms-auto size-4" />
          )}
        </button>
        {expanded && (
          <div className="space-y-2 px-2.5 pb-2">
            {loading || history.loading ? (
              <p role="status" className="text-muted-foreground">{gt`正在加载对话记录…`}</p>
            ) : null}
            {(history.error || loadError) && (
              <p role="status" className="wrap-anywhere text-destructive">
                {loadError ?? history.error}
              </p>
            )}
            {!loading && !loadError && (
              <EvolutionBranches
                {...props}
                hasEarlier={history.hasMoreHistory}
                middleId={middle?.userMessageId}
                gaps={history.gaps ?? []}
              />
            )}
            {!loading && !loadError && (history.hasMoreHistory || gap) && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-2xs text-muted-foreground">{gt`部分记录尚未加载`}</span>
                {history.hasMoreHistory ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={history.loading}
                    onClick={() => void loadOverview()}
                  >
                    {gt`加载开头`}
                  </Button>
                ) : thread && gap ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={history.loading}
                    onClick={() =>
                      void load({
                        environmentId: thread.environmentId,
                        input: { threadId: thread.threadId, gapSeamItemId: gap.seamItemId },
                      })
                    }
                  >
                    {gt`补载中间记录`}
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}

function EvolutionBranches({
  items,
  rows,
  target,
  hasEarlier,
  middleId,
  gaps,
  onSelect,
}: EvolutionProps & {
  readonly hasEarlier: boolean;
  readonly middleId: string | undefined;
  readonly gaps: readonly { readonly ordinal: number; readonly afterOrdinal: number }[];
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [limit, setLimit] = useState(0);
  const prompts = items.flatMap((item, index) => {
    const row = rows[item.rowIndex];
    if (row?.kind !== "message" || row.message.idleCompaction) return [];
    const presentation = resolveUserMessagePresentation(row.message);
    if (presentation.attribution === "t3code") return [];
    const ordinal = row.projectedItem?.item.ordinal;
    return [
      {
        item,
        index,
        row,
        ordinal,
        text: presentation.text,
        agent: presentation.attribution === "agent",
      },
    ];
  });
  const humanPrompts = prompts.filter((prompt) => !prompt.agent);
  const turns = humanPrompts.length > 0 ? humanPrompts : prompts;
  if (!turns.length) return <p className="text-muted-foreground">{gt`暂无可显示的提问`}</p>;
  const first = turns[0]!;
  const last = turns[turns.length - 1]!;
  const startsHere =
    !hasEarlier && !gaps.some((gap) => first.ordinal === undefined || gap.ordinal <= first.ordinal);
  const middle =
    gaps.length || hasEarlier
      ? turns.find((turn) => turn.row.message.id === middleId)
      : turns[Math.floor(turns.length / 2)];
  const overview = turns.filter((turn) => turn === first || turn === middle || turn === last);
  const rendered = limit ? turns.slice(0, limit) : overview;
  return (
    <>
      <ol className="ms-1 border-s border-primary/35 ps-2.5">
        {rendered.map((turn) => {
          const { item, row, text, ordinal } = turn;
          const label =
            turn === first && startsHere
              ? gt`开头`
              : turn === last
                ? gt`最近`
                : turn === middle
                  ? gt`中段`
                  : gt`提问`;
          // The next loaded reply may belong to a turn inside a missing page.
          const next = items[turn.index + 1];
          const followingRow = next ? rows[next.rowIndex] : undefined;
          const end =
            followingRow?.kind === "message" ? followingRow.projectedItem?.item.ordinal : undefined;
          const missing = gaps.find(
            (gap) =>
              ordinal !== undefined &&
              gap.afterOrdinal >= ordinal &&
              (end === undefined || gap.ordinal <= end),
          );
          let reply = item.assistantText;
          if (missing) {
            reply = null;
            for (let i = item.rowIndex + 1; i < (next?.rowIndex ?? rows.length); i++) {
              const candidate = rows[i];
              if (candidate?.kind !== "message" || candidate.message.role !== "assistant") continue;
              if (
                !candidate.projectedItem ||
                candidate.projectedItem.item.ordinal > missing.afterOrdinal
              )
                break;
              if (candidate.message.text.trim()) reply = candidate.message.text;
            }
          }
          const preview = resolveTimelineMinimapPreview({
            ...item,
            userText: text,
            assistantText: reply,
          });
          return (
            <li key={item.id} className="relative mb-1 last:mb-0">
              <span
                aria-hidden
                className="absolute top-2.5 -start-3.5 size-1.5 rounded-full bg-primary"
              />
              <button
                type="button"
                className="block w-full cursor-pointer rounded-md px-1.5 py-1 text-start hover:bg-muted"
                onClick={() => {
                  onSelect(item);
                  target.onNavigate();
                }}
              >
                <span className="flex items-baseline justify-between gap-1 text-2xs">
                  <span className="font-medium text-primary">{label}</span>
                  <time dateTime={row.createdAt} className="text-muted-foreground tabular-nums">
                    {formatShortTimestamp(row.createdAt, timestampFormat)}
                  </time>
                </span>
                <span dir="auto" className="mt-0.5 line-clamp-2 wrap-anywhere leading-5">
                  {preview?.userText ||
                    row.message.attachments?.map((a) => a.name).join(" · ") ||
                    gt`附件消息`}
                </span>
                {preview?.assistantText && (
                  <span
                    dir="auto"
                    className="mt-0.5 line-clamp-2 wrap-anywhere text-2xs leading-4 text-muted-foreground"
                  >
                    {gt`回复 · ${{ text: preview.assistantText }}`}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {turns.length > overview.length && (
        <div className="flex flex-wrap items-center gap-1">
          {limit < turns.length && (
            <Button type="button" variant="ghost" size="xs" onClick={() => setLimit(limit + 20)}>
              {limit ? gt`展开更多提问` : gt`展开已加载的提问（${{ count: turns.length }}）`}
            </Button>
          )}
          {limit > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setLimit(0)}
            >{gt`只看概览`}</Button>
          )}
        </div>
      )}
    </>
  );
}
