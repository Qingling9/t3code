import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { QhContextDetail, QhSkillMark } from "@t3tools/contracts/orchestrationV2";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { claudeSkillInvocation } from "@t3tools/shared/toolActivity";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import { BookOpenTextIcon, ChartSplineIcon, XIcon } from "lucide-react";
import type { TimelineEntry } from "../session-logic";
import { Button } from "../components/ui/button";
import { Toggle } from "../components/ui/toggle";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useStableCallback } from "../hooks/useStableCallback";
import { qhContextRead } from "../state/orchestration";
import { useAtomCommand } from "../state/use-atom-command";
import { useQhInspection } from "./useQhInspection";
import { QhInstructionDialog } from "./QhInstructionDialog";

export interface QhContextState {
  snapshot: ContextWindowSnapshot | null;
  limits: readonly {
    id: string;
    label: string;
    usedPercent: number;
    resetsAt?: string | undefined;
  }[];
  checkedAt?: string | undefined;
  summaries: readonly { runId: string | null; text: string }[];
}
type Status = "blocked" | "unavailable" | "loading" | "error" | "ready";
interface Monitor {
  data: QhContextDetail | null;
  status: Status;
  readPage: (before?: number) => void;
  showSkill: (name: string) => void;
}
export const QhMonitorContext = createContext<Monitor | null>(null);
const noMarks: readonly QhSkillMark[] = [];

export function QhMonitor({
  children,
  thread,
  open,
  version,
  enabled,
}: {
  children: ReactNode;
  thread: ScopedThreadRef;
  open: boolean;
  version: string;
  enabled: boolean;
}) {
  const { allowed, supported } = useQhInspection(thread.environmentId);
  const canRead = enabled && allowed && supported;
  const [report, setReport] = useState<{ data: QhContextDetail; page: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [skill, setSkill] = useState<string | null>(null);
  const [before, seek] = useState<number | undefined>(undefined);
  const [round, setRound] = useState(0);
  const shown = open ? before : undefined;
  const read = useAtomCommand(qhContextRead, { reportFailure: false });
  const current = useRef<AbortController | null>(null);
  const lastFetch = useRef({ time: Number.NEGATIVE_INFINITY, page: "" });
  const readPage = useStableCallback((cursor?: number) => {
    seek(cursor);
    setRound((n) => n + 1);
  });
  const showSkill = useStableCallback((name: string) => setSkill(name));
  const page = JSON.stringify([open, shown, round]);
  const data = report && (report.page === page || !open) ? report.data : null;
  const revision = JSON.stringify([page, shown === undefined ? version : null]);
  const refresh = useStableCallback(async (controller: AbortController, requested: string) => {
    if (requested !== revision) return false;
    lastFetch.current = { time: performance.now(), page };
    const result = await read(
      {
        environmentId: thread.environmentId,
        input: {
          threadId: thread.threadId,
          ...(shown === undefined ? {} : { before: shown }),
          ...(!open ? { badgesOnly: true } : {}),
        },
      },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return false;
    if (result._tag === "Failure") {
      setFailed(true);
      return false;
    }
    setFailed(false);
    const fresh = result.value;
    setReport({ data: fresh, page });
    return fresh.status === "pending";
  });
  // The provider's native token notifications drive refreshes. No idle interval,
  // global transcript scan, provider invocation, or background task after leaving.

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to only this thread's native usage notifications and page changes.
  useEffect(() => {
    current.current?.abort();
    if (!canRead) return;
    const controller = new AbortController();
    current.current = controller;
    let timer: number;
    const run = async () => {
      if (controller.signal.aborted) return;
      const hasMore = await refresh(controller, revision);
      if (!controller.signal.aborted && hasMore && tries++ < 32)
        timer = window.setTimeout(() => void run(), open ? 160 : 550);
    };
    let tries = 0;
    const last = lastFetch.current;
    const wait = Math.max(
      open ? 0 : 240,
      last.page === page ? (open ? 670 : 1800) - (performance.now() - last.time) : 0,
    );
    timer = window.setTimeout(() => void run(), wait);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [canRead, open, page, revision, refresh]);
  const status: Status = !supported
    ? "unavailable"
    : !canRead
      ? "blocked"
      : failed
        ? "error"
        : data
          ? "ready"
          : "loading";
  const value = enabled ? { data: canRead ? data : null, status, readPage, showSkill } : null;
  return (
    <QhMonitorContext value={value}>
      {children}
      {enabled && skill && (
        <QhInstructionDialog
          environmentId={thread.environmentId}
          threadId={thread.threadId}
          skill={skill}
          onClose={() => setSkill(null)}
        />
      )}
    </QhMonitorContext>
  );
}

function qhLocateSkillMarks(entries: readonly TimelineEntry[], observed: readonly QhSkillMark[]) {
  const activity: QhSkillMark[] = [...observed];
  const replies = new Map<string, Array<{ id: string; time: number }>>();
  const prompts = new Map<string, string>();
  const result = new Map<string, QhSkillMark[]>();
  for (const entry of entries) {
    if (entry.kind === "work") {
      const payload = entry.entry.structuredPayload;
      if (
        entry.entry.toolLifecycleStatus !== "completed" ||
        payload?.type !== "dynamic_tool" ||
        !entry.entry.runId
      )
        continue;
      const called = claudeSkillInvocation(payload.toolName, payload.input);
      if (called)
        activity.push({
          runId: entry.entry.runId,
          skill: called.name,
          at: entry.createdAt,
          evidence: "invoke",
        });
    }
    if (entry.kind !== "message" || entry.optimistic) continue;
    const run = entry.message.runId ?? entry.projectedItem?.item.runId;
    if (!run) continue;
    if (entry.message.role === "user") prompts.set(run, entry.message.id);
    if (entry.message.role !== "assistant") continue;
    let list = replies.get(run);
    if (!list) {
      list = [];
      replies.set(run, list);
    }
    list.push({ id: entry.message.id, time: Date.parse(entry.message.updatedAt) });
  }
  for (const mark of activity) {
    const turns = replies.get(mark.runId);
    const id =
      turns?.find((turn) => turn.time >= Date.parse(mark.at))?.id ??
      prompts.get(mark.runId) ??
      turns?.at(-1)?.id;
    if (!id) continue;
    let group = result.get(id);
    if (!group) {
      group = [];
      result.set(id, group);
    }
    if (!group.some((item) => item.skill === mark.skill)) group.push(mark);
  }
  return result;
}

const QhMarks = createContext<ReadonlyMap<string, QhSkillMark[]> | null>(null);
export function QhSkillPlacement({
  entries,
  children,
}: {
  entries: readonly TimelineEntry[];
  children: ReactNode;
}) {
  const monitor = use(QhMonitorContext);
  const marks = monitor?.data?.marks ?? noMarks;
  const grouped = monitor ? qhLocateSkillMarks(entries, marks) : null;
  return <QhMarks value={grouped}>{children}</QhMarks>;
}

export function QhSkillBadges({ messageId }: { messageId: string }) {
  const monitor = use(QhMonitorContext);
  const marks = use(QhMarks)?.get(messageId);
  const gt = useGT();
  if (!marks?.length || !monitor) return null;
  return (
    <div className="my-1 flex flex-wrap items-center gap-1.5" data-qh-skill-uses="">
      {marks.map((mark) => (
        <SharedTooltipTrigger
          key={mark.skill}
          label={
            mark.evidence === "read"
              ? gt`Skill file read · View this thread's settings`
              : gt`Skill loaded · View this thread's settings`
          }
          render={
            <button
              data-qh-skill-used={mark.skill}
              type="button"
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={(event) => {
                event.stopPropagation();
                monitor.showSkill(mark.skill);
              }}
            />
          }
        >
          <BookOpenTextIcon aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{mark.skill}</span>
        </SharedTooltipTrigger>
      ))}
    </div>
  );
}

export function QhContextToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const gt = useGT();
  const label = gt`Context usage`;
  return (
    <SharedTooltipTrigger label={label} side="bottom" render={<span className="flex shrink-0" />}>
      <Toggle
        data-qh-context-toggle=""
        pressed={open}
        onPressedChange={onToggle}
        variant="ghost"
        size="sm"
        className="shrink-0 [-webkit-app-region:no-drag]"
        aria-label={label}
      >
        <ChartSplineIcon className="size-4" />
      </Toggle>
    </SharedTooltipTrigger>
  );
}

export function QhContextMeter({
  snapshot,
  open,
  onToggle,
}: {
  snapshot: ContextWindowSnapshot | null;
  open: boolean;
  onToggle: () => void;
}) {
  const gt = useGT();
  const pct = snapshot?.usedPercentage ?? null;
  const label =
    pct !== null
      ? Math.round(pct) + "%"
      : snapshot?.usedTokens != null
        ? snapshot.usedTokens.toLocaleString()
        : gt`Not reported`;
  return (
    <button
      type="button"
      data-qh-context-meter=""
      aria-pressed={open}
      onClick={onToggle}
      aria-label={gt`Context usage` + " " + label}
    >
      <span>{gt`Context`}</span>
      <span aria-hidden data-qh-meter-track="">
        <span style={{ width: Math.min(100, Math.max(0, pct ?? 0)) + "%" }} />
      </span>
      <strong>{label}</strong>
    </button>
  );
}

export function QhContextAside({
  onClose,
  host,
}: {
  onClose: () => void;
  host: (element: HTMLDivElement | null) => void;
}) {
  const gt = useGT();
  return (
    <aside
      aria-label={gt`Context usage`}
      data-qh-context-aside=""
      className="flex h-full max-w-full shrink-0 flex-col border-s border-border bg-background text-foreground max-lg:absolute max-lg:end-0 max-lg:bottom-0 max-lg:z-20 max-lg:shadow-lg lg:pt-(--workspace-topbar-height)"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <ChartSplineIcon className="size-4 text-muted-foreground" />
        <h2 className="flex-1 text-sm font-semibold">{gt`Context usage`}</h2>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label={gt`Close`}>
          <XIcon className="size-4" />
        </Button>
      </div>
      <div ref={host} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" />
    </aside>
  );
}
