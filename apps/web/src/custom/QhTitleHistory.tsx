import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { QhTitleRevision } from "@t3tools/contracts/orchestrationV2";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { useGT } from "gt-react";
import { ChevronRightIcon, HistoryIcon, PencilIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Toggle } from "../components/ui/toggle";
import { useStableCallback } from "../hooks/useStableCallback";
import { serverEnvironment } from "../state/server";
import { qhTitleHistoryRead } from "../state/orchestration";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import type { EvolutionProps } from "./ProjectThreadEvolution";
import { qhSuggestTitle } from "./qhTitleTopic";

function useTitleHistoryAvailable(thread: ScopedThreadRef) {
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(thread.environmentId),
    (value) => value?.qhTitleHistory === true,
  );
  const allowed = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  return supported && allowed;
}

export function TitleHistoryToggle({
  thread,
  open,
  onToggle,
}: {
  readonly thread: ScopedThreadRef;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const enabled = useTitleHistoryAvailable(thread);
  if (!enabled) return null;
  const label = gt`Title history`;
  return (
    <SharedTooltipTrigger render={<span className="flex shrink-0" />} label={label} side="bottom">
      <Toggle
        data-qh-title-history-toggle=""
        className="shrink-0 [-webkit-app-region:no-drag]"
        size="sm"
        variant="ghost"
        pressed={open}
        onPressedChange={onToggle}
        aria-label={label}
      >
        <HistoryIcon className="size-4" />
      </Toggle>
    </SharedTooltipTrigger>
  );
}

export function QhTitleHistory(props: EvolutionProps & { readonly thread: ScopedThreadRef }) {
  const gt = useGT();
  const { thread, target } = props;
  const available = useTitleHistoryAvailable(thread);
  const [expanded, setExpanded] = useState(target.titleFocus);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const busy = useRef(false);
  const change = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  if (!available) return null;
  const current = target.title;
  const save = async () => {
    const title = editing?.trim();
    if (!title || busy.current || title === current) return;
    busy.current = true;
    setError(false);
    setSaving(true);
    const result = await change({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, title },
    });
    busy.current = false;
    setSaving(false);
    if (result._tag === "Failure") {
      setError(true);
      return;
    }
    setEditing(null);
  };
  const prompts = props.items.flatMap((item) => {
    const row = props.rows[item.rowIndex];
    if (row?.kind !== "message" || row.message.idleCompaction) return [];
    const message = resolveUserMessagePresentation(row.message);
    if (message.attribution === "agent" || message.attribution === "t3code") return [];
    const text = message.text.trim().slice(0, 640);
    return text ? [{ item, text, at: Date.parse(row.createdAt) }] : [];
  });
  const suggestion = qhSuggestTitle(
    current,
    prompts.slice(-3).map((p) => p.text),
  );
  return (
    <section
      data-qh-title-history=""
      className="mb-2 rounded-xl border border-border bg-card text-xs"
    >
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left font-medium hover:bg-muted/60"
      >
        <HistoryIcon className="size-3.5 shrink-0 text-primary" />
        {gt`Title history`}
        {suggestion && !expanded && (
          <span className="ms-auto text-2xs text-primary">{gt`Suggested title`}</span>
        )}
        <ChevronRightIcon className={expanded ? "ms-auto size-4 rotate-90" : "ms-auto size-4"} />
      </button>
      {expanded && (
        <div className="space-y-2 px-2.5 pb-2.5">
          {editing === null ? (
            <>
              <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/55 px-2 py-1">
                <span className="shrink-0 text-2xs text-muted-foreground">{gt`Current title`}</span>
                <span className="min-w-0 flex-1 wrap-anywhere font-medium" dir="auto">
                  {current}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Edit thread title`}
                  onClick={() => setEditing(current)}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
              </div>
              {suggestion && !target.loading && (
                <button
                  type="button"
                  data-qh-suggest-title=""
                  className="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-muted/60"
                  onClick={() => setEditing(suggestion)}
                >
                  <span className="shrink-0 text-2xs text-primary">{gt`Suggested title`}</span>
                  <span dir="auto" className="wrap-anywhere">
                    {suggestion}
                  </span>
                </button>
              )}
            </>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <Input
                autoFocus
                aria-label={gt`Thread title`}
                value={editing}
                disabled={saving}
                onChange={(e) => setEditing(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    setEditing(null);
                    setError(false);
                  }
                }}
              />
              {error && (
                <p role="alert" className="text-destructive">{gt`Failed to rename thread`}</p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setEditing(null);
                    setError(false);
                  }}
                  disabled={saving}
                >{gt`Cancel`}</Button>
                <Button
                  type="submit"
                  size="xs"
                  disabled={!editing.trim() || saving || editing.trim() === current}
                >{gt`Save`}</Button>
              </div>
            </form>
          )}
          <TitleRevisions
            key={current}
            thread={thread}
            current={current}
            pending={saving}
            onUse={setEditing}
            onNavigate={props.target.onNavigate}
            prompts={prompts.map((p) => ({
              text: p.text,
              at: p.at,
              select: () => props.onSelect(p.item),
            }))}
          />
        </div>
      )}
    </section>
  );
}

function TitleRevisions({
  thread,
  current,
  pending,
  onUse,
  onNavigate,
  prompts,
}: {
  readonly thread: ScopedThreadRef;
  readonly current: string;
  readonly pending: boolean;
  readonly onUse: (title: string) => void;
  readonly onNavigate: () => void;
  readonly prompts: readonly {
    readonly text: string;
    readonly at: number;
    readonly select: () => void;
  }[];
}) {
  const gt = useGT();
  const [rows, setRows] = useState<readonly QhTitleRevision[]>([]);
  const [more, setMore] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const request = useRef<AbortController | null>(null);
  const read = useAtomCommand(qhTitleHistoryRead, { reportFailure: false });
  const load = useStableCallback(async (before?: number) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    const result = await read(
      {
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, ...(before === undefined ? {} : { before }) },
      },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    if (result._tag === "Failure") {
      setStatus("error");
      return;
    }
    setRows((prev) =>
      before === undefined ? result.value.entries : [...prev, ...result.value.entries],
    );
    setMore(result.value.hasMore);
    setStatus("ready");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch this host's title log only while its history is expanded; cancel on navigation.
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);
  const previous = rows[0]?.title === current ? rows.slice(1) : rows;
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <>
      {previous.length === 0 && status === "ready" && (
        <p className="px-2 py-1 text-muted-foreground">{gt`No previous titles recorded`}</p>
      )}
      <ol className="space-y-1.5">
        {previous.map((entry, index) => {
          const stamp = entry.changedAt === null ? Number.NaN : Date.parse(entry.changedAt);
          const newer = (index ? previous[index - 1] : rows[0])?.changedAt;
          const end = newer ? Date.parse(newer) : Number.NaN;
          const prompt = prompts.find((p) => p.at >= stamp && p.at < end);
          return (
            <li key={entry.sequence} className="border-s-2 border-border ps-2">
              <div className="flex items-center gap-1">
                <div className="min-w-0 flex-1">
                  <div className="text-2xs text-muted-foreground tabular-nums">
                    {Number.isFinite(stamp) ? date.format(stamp) : gt`Time unavailable`}
                  </div>
                  <div className="wrap-anywhere py-0.5 font-medium" dir="auto">
                    {entry.title}
                  </div>
                </div>
                <SharedTooltipTrigger
                  label={gt`Reuse this title`}
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Reuse this title`}
                      disabled={pending}
                      onClick={() => onUse(entry.title)}
                    />
                  }
                >
                  <RotateCcwIcon className="size-3.5" />
                </SharedTooltipTrigger>
              </div>
              {prompt && (
                <button
                  type="button"
                  className="line-clamp-2 w-full cursor-pointer rounded-md py-0.5 text-start wrap-anywhere text-muted-foreground hover:bg-muted hover:text-primary"
                  dir="auto"
                  onClick={() => {
                    prompt.select();
                    onNavigate();
                  }}
                >
                  {prompt.text}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {status === "loading" && (
        <p role="status" className="text-muted-foreground">{gt`Loading…`}</p>
      )}
      {status === "error" && (
        <p role="alert" className="text-muted-foreground">{gt`Could not load title history`}</p>
      )}
      {status !== "loading" && (more || status === "error") && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => void load(rows.at(-1)?.sequence)}
        >
          {status === "error" ? gt`Retry` : gt`Show earlier titles`}
        </Button>
      )}
    </>
  );
}
