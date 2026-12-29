import type {
  QhContextDetail,
  QhContextSample,
  QhParts,
  QhMeter,
} from "@t3tools/contracts/orchestrationV2";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { useGT } from "gt-react";
import { use, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import type { EvolutionProps } from "./ProjectThreadEvolution";
import { QhMonitorContext, type QhContextState } from "./QhMonitor";
import { Button } from "../components/ui/button";

const n = (value: number | null | undefined) => (value == null ? "–" : value.toLocaleString());
const delta = (v: number) => (v > 0 ? "+" + n(v) : n(v));
function percent(part: number, total: number) {
  if (total <= 0) return "–";
  const value = (part / total) * 100;
  if (value > 0 && value < 1) return "<1%";
  return Math.round(value) + "%";
}
const when = (value: string | undefined) =>
  !value || !Number.isFinite(Date.parse(value))
    ? "–"
    : new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(Date.parse(value));
const duration = (ms: number | null) => {
  if (ms === null) return "–";
  const secs = Math.round(ms / 1000);
  return [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
};

function Track({ value, max }: { value: number | null; max: number | null }) {
  return (
    <div data-qh-meter-track="" aria-hidden>
      <span
        style={{
          width: Math.min(100, Math.max(0, value !== null && max ? (value / max) * 100 : 0)) + "%",
        }}
      />
    </div>
  );
}

function useCategoryNames(): Record<keyof QhParts, string> {
  const gt = useGT();
  return {
    system: gt`System & developer`,
    rules: "AGENTS.md",
    skills: "Skills",
    user: gt`User messages`,
    assistant: gt`Visible replies`,
    definitions: gt`Tool definitions`,
    calls: gt`Tool calls`,
    results: gt`Tool results`,
    environment: gt`Environment information`,
  };
}

function QhBreakdown({ point, step }: { point: QhContextSample; step: boolean }) {
  const gt = useGT();
  const labels = useCategoryNames();
  const rows = step ? point.additions : point.parts;
  const total = Object.values(rows).reduce((a, v) => a + v, 0);
  const actual = point.used;
  const warning = actual != null && total > actual;
  return (
    <section className="grid min-w-0 gap-2.5" data-qh-context-parts="">
      <div className="flex items-baseline justify-between gap-2">
        <strong>{step ? gt`Text added at this step` : gt`Observed composition`}</strong>
        <span className="text-xs text-muted-foreground">{gt`Estimate`}</span>
      </div>
      {(Object.keys(labels) as Array<keyof QhParts>)
        .filter((key) => !step || rows[key] > 0)
        .map((key) => (
          <div
            key={key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1"
          >
            <span>{labels[key]}</span>
            <span className="text-xs tabular-nums">
              {rows[key] ? "≈ " + n(rows[key]) : "–"}
              {!step && actual && !warning && rows[key] ? " · " + percent(rows[key], actual) : null}
            </span>
            <div className="col-span-2">
              <Track value={rows[key]} max={step || warning ? total : actual} />
            </div>
          </div>
        ))}
      {!step && actual != null && actual > total && (
        <div className="flex justify-between text-muted-foreground">
          <span>{gt`Unclassified`}</span>
          <span>≈ {n(actual - total)}</span>
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {warning
          ? gt`The estimate exceeds the reported window. Shares are not reliable here.`
          : step
            ? gt`Rough text estimate. A window change can also include compaction and hidden overhead.`
            : gt`Estimated from recorded text, roughly four Latin characters or one Chinese character per token. Unknowns include images, hidden data and provider overhead.`}
      </p>
      {point.incomplete && (
        <p className="text-xs text-muted-foreground">{gt`A gap in the record makes this estimate incomplete.`}</p>
      )}
    </section>
  );
}

function QhChart({
  samples,
  index,
  pick,
}: {
  samples: QhContextDetail["samples"];
  index: number;
  pick: (v: number) => void;
}) {
  const gt = useGT();
  const labels = useCategoryNames();
  const ceiling = Math.max(1, ...samples.map((p) => p.used ?? 0));
  const width = 320;
  const x = (i: number) =>
    samples.length === 1 ? 160 : 6 + ((width - 12) * i) / (samples.length - 1);
  const y = (u: number) => 88 - (76 * u) / ceiling;
  const point = samples[index];
  const ticks = new Set<number>();
  let path = "",
    gap = true;
  for (const [i, p] of samples.entries()) {
    if (p.used === null) {
      gap = true;
      continue;
    }
    path +=
      (gap || p.previous === null ? "M" : "L") + x(i).toFixed(1) + " " + y(p.used).toFixed(1) + " ";
    gap = false;
    if (p.skills.length || p.reads) ticks.add(i);
  }
  return (
    <div data-qh-chart="">
      <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
        <span>{n(ceiling)} tokens</span>
        <span>{gt`By request`}</span>
      </div>
      <svg viewBox="0 0 320 104" className="block w-full" aria-hidden="true">
        {[12, 50, 88].map((a) => (
          <path
            key={a}
            d={"M6 " + a + "H314"}
            fill="none"
            stroke="currentColor"
            opacity=".12"
            strokeDasharray="3 4"
          />
        ))}
        <path
          d={path}
          fill="none"
          stroke="var(--qh-inspect-accent)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {samples.map((p, i) =>
          p.kind !== "usage" ? (
            <path
              key={p.at + p.kind + p.runId}
              d={"M" + x(i) + " 5V96"}
              stroke="var(--qh-inspect-event)"
              strokeWidth="2"
              strokeDasharray="3 2"
            />
          ) : null,
        )}
        {[...ticks].map((i) => (
          <circle
            key={x(i)}
            cx={x(i)}
            cy={98}
            r={samples[i]!.skills.length ? 2.5 : 1.25}
            fill={samples[i]!.skills.length ? "var(--qh-inspect-skill)" : "currentColor"}
            opacity={samples[i]!.skills.length ? 1 : 0.35}
          />
        ))}
        <path d={"M" + x(index) + " 4V94"} stroke="currentColor" strokeWidth="1" opacity=".52" />
        {point?.used != null && (
          <circle
            cx={x(index)}
            cy={y(point.used)}
            r="4.4"
            stroke="var(--background)"
            strokeWidth="2"
            fill="var(--qh-inspect-accent)"
          />
        )}
      </svg>
      <input
        type="range"
        min={0}
        max={samples.length - 1}
        value={index}
        aria-label={gt`Select a recorded step`}
        onChange={(e) => pick(e.currentTarget.valueAsNumber)}
        disabled={samples.length < 2}
      />
      <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        <span>
          <i data-qh-event="read" /> {gt`File read`}
        </span>
        <span>
          <i data-qh-event="skill" /> {labels.skills}
        </span>
        <span>
          <i data-qh-event="compact" /> {gt`Compaction or pruning`}
        </span>
      </div>
    </div>
  );
}

function QhStepSource({
  section,
  step,
  context,
}: {
  section: EvolutionProps;
  step: QhContextSample;
  context: QhContextState;
}) {
  const gt = useGT();
  const labels = useCategoryNames();
  const monitor = use(QhMonitorContext);
  const { target, rows, items, onSelect } = section;
  const run = target.runs.find((r) => r.id === step.runId);
  const prompt = items.find((item) => {
    const row = rows[item.rowIndex];
    return (
      row?.kind === "message" &&
      (row.message.id === run?.userMessageId ||
        (row.message.runId ?? row.projectedItem?.item.runId) === step.runId)
    );
  });
  const entry = prompt ? rows[prompt.rowIndex] : null;
  const text =
    entry?.kind === "message" ? resolveUserMessagePresentation(entry.message).text : null;
  const visible = rows.flatMap((row) =>
    row.kind === "message" &&
    row.message.role === "assistant" &&
    row.message.runId === step.runId &&
    row.message.text &&
    Date.parse(row.message.createdAt) <= Date.parse(step.at)
      ? [row.message.text]
      : [],
  );
  const summary = context.summaries.find((s) => s.runId === step.runId);
  const h = step.history;
  const kept = h
    ? new Set(target.runs.filter((r) => h.keptRuns.includes(r.id)).map((r) => r.userMessageId))
    : null;
  const before = step.previous;
  const after = step.kind === "usage" ? step.used : step.following;
  const description =
    step.kind === "compact"
      ? gt`Compaction`
      : step.kind === "prune"
        ? gt`Pruning`
        : step.kind === "rollback"
          ? gt`Rollback`
          : (step.model ?? gt`Request`);
  return (
    <section className="grid min-w-0 gap-2" data-qh-context-step="">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <strong className="wrap-anywhere">{description}</strong>
        <span className="text-xs text-muted-foreground tabular-nums">{when(step.at)}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2 font-medium tabular-nums">
        <span>
          {n(before)} → {n(after)}
        </span>
        {before != null && after != null && <strong>{delta(after - before)}</strong>}
      </div>
      {step.kind !== "usage" && (
        <p className="text-xs text-muted-foreground">{gt`Nearest window readings. Intervening actions can affect the difference.`}</p>
      )}
      {(step.kind === "usage" || (step.kind === "compact" && step.input != null)) && (
        <div className="text-xs text-muted-foreground tabular-nums">
          {step.kind === "compact" && <p className="font-medium">{gt`Compaction request`}</p>}
          {gt`Input`} {n(step.input)} · {gt`Cached`} {n(step.cached)} · {gt`Output`}{" "}
          {n(step.output)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {step.steps.map((key) => (
          <span data-qh-event-tag="" key={key}>
            {Object.hasOwn(labels, key) ? labels[key as keyof QhParts] : key}
          </span>
        ))}
        {step.reads > 0 && (
          <span data-qh-event-tag="">
            {gt`File read`} × {step.reads}
          </span>
        )}
        {step.skills.map((skill) => (
          <button
            type="button"
            key={skill}
            data-qh-event-tag="skill"
            onClick={() => monitor?.showSkill(skill)}
          >
            {skill}
          </button>
        ))}
      </div>
      {step.kind === "compact" && (
        <div className="grid gap-2 text-xs leading-relaxed">
          {h ? (
            <>
              <p>
                {gt`Comparable text items`} {h.previous} → {h.after} · {gt`Exact matches`} {h.kept}
              </p>
              <p>
                {gt`User messages`} {h.user} · {gt`Visible replies`} {h.assistant} ·{" "}
                {gt`Tool records`} {h.tools}
              </p>
              {kept &&
                items.map((item) => {
                  const row = rows[item.rowIndex];
                  if (row?.kind !== "message" || !kept.has(row.message.id)) return null;
                  return (
                    <button
                      key={row.message.id}
                      type="button"
                      className="truncate text-start hover:underline"
                      onClick={() => {
                        onSelect(item);
                        target.onNavigate();
                      }}
                    >
                      {gt`Retained text`} · {resolveUserMessagePresentation(row.message).text}
                    </button>
                  );
                })}
              <p className="text-muted-foreground">{gt`Compared against replacement history. Unmatched items may be summarized. Later retention is unknown.`}</p>
            </>
          ) : (
            <p>{gt`No comparable history reported.`}</p>
          )}
          {summary ? (
            <details>
              <summary>{gt`Recorded summary`}</summary>
              <p className="whitespace-pre-wrap wrap-anywhere select-text">{summary.text}</p>
            </details>
          ) : (
            <p>{gt`No visible summary reported.`}</p>
          )}
        </div>
      )}
      {text && prompt && (
        <button
          type="button"
          className="flex min-w-0 items-center gap-2 text-start hover:underline"
          onClick={() => {
            onSelect(prompt);
            target.onNavigate();
          }}
        >
          <span className="line-clamp-2 flex-1 wrap-anywhere">{text}</span>
          <ChevronRightIcon className="size-3.5 shrink-0" />
        </button>
      )}
      {(text || visible.length > 0) && (
        <details>
          <summary className="cursor-pointer text-xs">{gt`Visible text from this turn`}</summary>
          <p className="my-2 text-xs text-muted-foreground">{gt`From this conversation, not a copy of the complete model input. Hidden instructions and reasoning are excluded.`}</p>
          <div className="grid max-h-72 gap-2 overflow-auto rounded-lg border border-border/70 p-2.5 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">
            {text && (
              <p>
                <b>{gt`You`}</b>
                {"\n"}
                {text}
              </p>
            )}
            {visible.length > 0 && (
              <p>
                <b>{gt`Visible replies`}</b>
                {"\n"}
                {visible.join("\n\n")}
              </p>
            )}
          </div>
        </details>
      )}
    </section>
  );
}

function QhUsageLedger({
  data,
  state,
  threadId,
}: {
  data: QhContextDetail | null;
  state: QhContextState;
  threadId: string;
}) {
  const gt = useGT();
  const all = data?.usage ?? [];
  const main = all.filter((row) => row.threadId === threadId);
  const children = all.filter((row) => row.threadId !== threadId);
  const measured = main.filter((row) => row.runs > row.missing);
  const tokens = measured.reduce((sum, row) => sum + row.input + row.output, 0);
  const show = (row: QhMeter) => {
    const mainAgent = row.threadId === threadId;
    const measured = row.runs > row.missing;
    return (
      <div
        key={JSON.stringify([row.threadId, row.model])}
        className="grid gap-1.5 border-t border-border pt-2 tabular-nums"
      >
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <strong className="min-w-0 flex-1 wrap-anywhere">
            {mainAgent ? row.model || gt`Unknown model` : row.agent}
          </strong>
          <b>{measured ? n(row.input + row.output) : "–"}</b>
        </div>
        {!mainAgent && <span className="text-xs text-muted-foreground">{row.model}</span>}
        <div className="flex flex-wrap gap-x-3 text-xs">
          <span>
            {gt`Input`} {measured ? n(row.input) : "–"}
          </span>
          <span>
            {gt`Output`} {measured ? n(row.output) : "–"}
          </span>
          <span>
            {gt`Cache hit rate`} {row.cached === null ? "–" : percent(row.cached, row.input)}
          </span>
        </div>
        <div className="text-xs text-muted-foreground">
          {gt`Measured time`} {duration(row.elapsedMs)} · {gt`Total work`} {duration(row.workMs)}
        </div>
        {row.extra != null && (
          <span className="text-xs">
            {gt`Other provider usage, separate`} {n(row.extra)}
          </span>
        )}
        {row.missing + row.partial > 0 && (
          <span className="text-xs text-muted-foreground">
            {gt`Incomplete turns`} {row.missing + row.partial} / {row.runs}
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="grid min-w-0 gap-3" data-qh-meter-ledger="">
      <div className="flex items-center justify-between font-medium">
        <span>{gt`Main conversation`}</span>
        <span>{measured.length ? n(tokens) : "–"} tokens</span>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{gt`Reported input and output across turns. Cached tokens are included in input. An incomplete turn counts only what was reported.`}</p>
      {main.map(show)}
      <div className="flex items-center justify-between font-medium">
        <span>{gt`Subagents`}</span>
        <span>{new Set(children.map((r) => r.threadId)).size}</span>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{gt`Linked children with recorded turns are listed separately. Provider totals may overlap.`}</p>
      {children.map(show)}
      <div className="flex items-center justify-between border-t border-border pt-3 font-medium">
        <span>{gt`Account limits`}</span>
        <span className="text-xs text-muted-foreground">{when(state.checkedAt)}</span>
      </div>
      {!state.limits.length && <span>{gt`Not reported`}</span>}
      {state.limits.map((w) => (
        <div className="grid gap-1" key={w.id}>
          <div className="flex items-center justify-between text-xs">
            <span>{w.label}</span>
            <span>
              {gt`Used`} {Math.round(w.usedPercent)}%
            </span>
          </div>
          <Track value={w.usedPercent} max={100} />
          {w.resetsAt && (
            <span className="text-xs text-muted-foreground">
              {gt`Resets`} {when(w.resetsAt)}
            </span>
          )}
        </div>
      ))}
      <p className="text-xs leading-relaxed text-muted-foreground">{gt`The selected provider reports account-wide limits. This conversation's subscription cost was not reported separately.`}</p>
    </div>
  );
}

type Page = "changes" | "parts" | "usage";
export function QhContextDetails(props: EvolutionProps) {
  const gt = useGT();
  const scope = use(QhMonitorContext);
  const [tab, selectTab] = useState<Page>("changes");
  const [target, setTarget] = useState<QhContextSample | null>(null);
  const state = props.target.contextFocus;
  if (!scope || !state) return null;
  const snap = state.snapshot;
  const pct = snap?.usedPercentage;
  const { data, status, readPage } = scope;
  const samples = data?.samples ?? [];
  const index = target
    ? samples.findIndex(
        (p) => p.at === target.at && p.kind === target.kind && p.runId === target.runId,
      )
    : -1;
  const selected = index < 0 ? samples.length - 1 : index;
  const point = samples[selected];
  const start = data?.next ?? 0;
  const pages = [
    ["changes", gt`Context changes`],
    ["parts", gt`Composition`],
    ["usage", gt`Usage`],
  ] as const;
  const pick = (index: number) => setTarget(samples[index] ?? null);
  const fault =
    status === "blocked"
      ? gt`Environment maintenance and file access are required.`
      : status === "unavailable"
        ? gt`This environment has not reported QH inspection support.`
        : status === "loading"
          ? gt`Reading this environment…`
          : status === "error"
            ? gt`Could not refresh these records.`
            : data?.status === "pending"
              ? gt`Reading recorded steps…`
              : data?.status === "partial"
                ? gt`Some records could not be matched. Only verified steps are shown.`
                : data?.status === "unsupported"
                  ? gt`No Codex request log for this conversation. See Usage for reported turn totals.`
                  : data?.status === "missing"
                    ? gt`No matching local request history. The provider reading is shown above.`
                    : null;
  return (
    <div data-qh-inspect="" className="grid min-w-0 gap-3 px-4 py-3 text-sm">
      <section className="grid min-w-0 gap-2" data-qh-snapshot="">
        <div className="flex items-baseline justify-between">
          <span className="font-medium">{gt`Latest window`}</span>
          <strong className="text-lg tabular-nums">
            {pct == null ? gt`Not reported` : Math.round(pct) + "%"}
          </strong>
        </div>
        <Track value={snap?.usedTokens ?? null} max={snap?.maxTokens ?? null} />
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs tabular-nums">
          <span>
            {n(snap?.usedTokens)} / {n(snap?.maxTokens)} tokens
          </span>
          <span>
            {gt`Remaining`} {n(snap?.remainingTokens)}
          </span>
        </div>
        <div className="flex flex-wrap justify-between text-xs text-muted-foreground">
          <span>{gt`Provider reading`}</span>
          <span>{when(snap?.updatedAt)}</span>
        </div>
      </section>
      <div className="flex gap-1" data-qh-context-tabs="">
        {pages.map(([key, label]) => (
          <Button
            type="button"
            key={key}
            size="sm"
            variant={key === tab ? "secondary" : "ghost"}
            className="flex-1"
            aria-pressed={tab === key}
            data-qh-stat={key}
            onClick={() => selectTab(key)}
          >
            {label}
          </Button>
        ))}
        {status !== "blocked" && status !== "unavailable" && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Refresh`}
            onClick={() => {
              pick(-1);
              readPage();
            }}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
        )}
      </div>
      {fault && (
        <p className="text-xs leading-relaxed text-muted-foreground" role="status">
          {fault}
        </p>
      )}
      {tab === "usage" ? (
        <QhUsageLedger data={data} state={state} threadId={props.target.thread?.threadId ?? ""} />
      ) : point && data ? (
        <>
          <div className="flex items-center justify-between gap-1 text-xs">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Previous step`}
              disabled={selected === 0}
              onClick={() => pick(selected - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="tabular-nums">
              {gt`Step`} {start + selected + 1} / {data.total}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Next step`}
              disabled={selected === samples.length - 1}
              onClick={() => pick(selected + 1)}
            >
              <ChevronRightIcon />
            </Button>
            {start > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  pick(-1);
                  readPage(start);
                }}
              >{gt`Earlier`}</Button>
            )}
            {start + samples.length < data.total && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  pick(-1);
                  readPage(Math.min(data.total, start + samples.length + 240));
                }}
              >{gt`Newer steps`}</Button>
            )}
            {(start + samples.length < data.total || target) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  pick(-1);
                  readPage();
                }}
              >{gt`Latest`}</Button>
            )}
          </div>
          {tab === "changes" ? (
            <>
              <QhChart samples={samples} index={selected} pick={pick} />
              <QhStepSource section={props} step={point} context={state} />
              {point.kind === "usage" && <QhBreakdown point={point} step />}
            </>
          ) : (
            <>
              <QhBreakdown point={point} step={false} />
              <QhStepSource section={props} step={point} context={state} />
            </>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`A recorded item does not guarantee the model still remembers it. Only explicit replacement records can be compared.`}</p>
        </>
      ) : null}
    </div>
  );
}
