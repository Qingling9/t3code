import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  QhSourceLabel,
  QhSourceUse,
  QhContextDetail,
} from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { ListChecksIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Toggle } from "../components/ui/toggle";
import { useStableCallback } from "../hooks/useStableCallback";
import { qhContextRead, qhInstructionsRead } from "../state/orchestration";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { QhInstructionDialog } from "./QhInstructionDialog";
import { useQhInspection } from "./useQhInspection";

type Inventory = { items: readonly QhSourceLabel[]; partial: boolean };
const identifier = ({ category, label }: QhSourceLabel) => category + "|" + label.toLowerCase();
function Report({
  thread,
  onClose,
  onReveal,
  onRefresh,
}: {
  thread: ScopedThreadRef;
  onClose: () => void;
  onReveal: (name: string) => void;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const { threadId, environmentId } = thread;
  const read = useAtomCommand(qhContextRead, { reportFailure: false });
  const configured = useAtomCommand(qhInstructionsRead, { reportFailure: false });
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [data, setData] = useState<QhContextDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const fetchData = useStableCallback(async (signal: AbortSignal) => {
    const result = await read(
      { environmentId, input: { threadId, inspectSources: true, badgesOnly: true } },
      { signal },
    );
    if (signal.aborted) return false;
    if (result._tag === "Failure" || !result.value.sources) {
      setFailed(true);
      return false;
    }
    setData(result.value);
    return result.value.status === "pending";
  });
  const fetchInventory = useStableCallback(async (signal: AbortSignal) => {
    const result = await configured(
      { environmentId, input: { threadId, inventoryOnly: true } },
      { signal },
    );
    if (!signal.aborted)
      setInventory(
        result._tag === "Success" && result.value.inventory
          ? { items: result.value.inventory, partial: result.value.partial }
          : { items: [], partial: true },
      );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch only while the source report is visible. A large log is read in bounded pages.
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let tries = 0;
    const load = async () => {
      if ((await fetchData(controller.signal)) && !controller.signal.aborted && ++tries < 32)
        timer = window.setTimeout(() => void load(), 180);
    };
    void load();
    void fetchInventory(controller.signal);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [fetchData, fetchInventory]);
  const sources = data?.sources ?? [];
  const categories: Record<QhSourceLabel["category"], string> = {
    skill: "Skills",
    md: gt`Prompt files`,
    injection: gt`Extra instructions`,
    hook: "Hooks",
  };
  const actions: Record<QhSourceUse["evidence"], string> = {
    load: gt`Loaded`,
    read: gt`Read`,
    invoke: gt`Invoked`,
    included: gt`In context`,
    started: gt`Started`,
    finished: gt`Finished`,
  };
  const terms: Record<string, string> = {
    "qh-mode-on": gt`Qingling mode on`,
    "qh-mode-off": gt`Qingling mode off`,
    developer_instructions: gt`Additional instructions`,
    user_instructions: gt`User instructions`,
    instructions: gt`Custom instructions`,
    model_instructions_file: gt`Model instruction file`,
    threadTitleInstructions: gt`Thread naming`,
    reviewGuideInstructions: gt`Code review`,
    branchNameInstructions: gt`Branch naming`,
    sourceControlWritingStyle: gt`Source control writing`,
  };
  const name = (item: QhSourceLabel) =>
    item.category === "injection" ? (terms[item.label] ?? item.label) : item.label;
  const confirmed = new Set(sources.map(identifier));
  const rest = inventory?.items.filter((i) => !confirmed.has(identifier(i))) ?? [];
  const loading = (!data && !failed) || !inventory;
  const groups = Object.entries(categories);
  const seen = new Set(sources.map((r) => r.category));
  const unknown = groups
    .filter(([k]) => !seen.has(k as QhSourceLabel["category"]))
    .map(([, label]) => label);
  return (
    <Dialog
      open
      onOpenChange={(active) => {
        if (!active) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <ListChecksIcon className="size-4.5 text-muted-foreground" />
              {gt`Sources in this conversation`}
            </span>
          </DialogTitle>
          <DialogDescription>{gt`Only events matched to this conversation are shown. Loading instructions does not prove they were followed. Commands and prompt text stay hidden.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-4 text-sm" data-qh-sources="">
            <div className="flex items-center gap-2">
              <h3 className="me-auto text-sm font-semibold">{gt`Recorded activity`}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onReveal("")}
              >{gt`Instructions & extensions`}</Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Refresh`}
                disabled={loading}
                onClick={onRefresh}
              >
                <RefreshCwIcon className="size-4" />
              </Button>
            </div>
            {(loading || data?.status === "pending") && !failed && (
              <p
                role="status"
                className="text-muted-foreground"
              >{gt`Reading conversation records…`}</p>
            )}
            {(failed ||
              (data && data.status !== "ready" && data.status !== "pending") ||
              inventory?.partial) && (
              <p
                role="status"
                className="rounded-lg bg-muted/60 p-2 text-xs leading-5"
              >{gt`Some records are unavailable. Detailed evidence currently comes from local Codex sessions only.`}</p>
            )}
            {groups.map(([key, title]) => {
              const rows = sources.filter((r) => r.category === key);
              if (!rows.length) return null;
              return (
                <section key={key} className="grid gap-1.5" data-qh-observed={key}>
                  <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
                  <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                    {rows.map((row) => (
                      <div
                        key={identifier(row) + row.evidence}
                        className="flex flex-wrap items-center gap-2 bg-muted/15 px-3 py-2"
                      >
                        {row.category === "skill" ? (
                          <button
                            type="button"
                            className="me-auto min-w-0 cursor-pointer text-start font-medium break-all underline-offset-2 hover:underline"
                            onClick={() => onReveal(row.label)}
                          >
                            {name(row)}
                          </button>
                        ) : (
                          <span className="me-auto min-w-0 font-medium wrap-anywhere">
                            {name(row)}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {row.last && (
                            <time className="me-2" dateTime={row.last}>
                              {new Date(row.last).toLocaleDateString()}
                            </time>
                          )}
                          {actions[row.evidence]} · {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
            {!loading && !!unknown.length && (
              <div
                className="rounded-xl border border-dashed border-border px-3 py-2 text-xs leading-5 text-muted-foreground"
                data-qh-unconfirmed=""
              >
                <strong>{gt`Not confirmed`}</strong> · {unknown.join(" / ")}
                <div>{gt`No matching event was found. This does not mean these sources were unused.`}</div>
              </div>
            )}
            {!loading && (
              <details className="rounded-xl border border-border p-3" data-qh-inventory="">
                <summary className="cursor-pointer font-medium">
                  {gt`Configured without a matching event`} · {rest.length}
                </summary>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{gt`This is a snapshot of available settings. Names are grouped, and matching names can refer to different files or hooks.`}</p>
                {groups.map(([key, title]) => {
                  const rows = rest.filter((r) => r.category === key);
                  return rows.length ? (
                    <section key={key} className="mt-3 grid gap-1.5">
                      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {rows.map((row) => (
                          <span
                            key={identifier(row)}
                            className="max-w-full rounded-md bg-muted px-2 py-1 text-xs break-all"
                          >
                            {name(row)}
                          </span>
                        ))}
                      </div>
                    </section>
                  ) : null;
                })}
              </details>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function QhSourcesToggle({ thread }: { thread: ScopedThreadRef }) {
  const gt = useGT();
  const { allowed } = useQhInspection(thread.environmentId);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(thread.environmentId),
    (c) => c?.qhSourceUsage === true,
  );
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const [inspect, reveal] = useState<string | null>(null);
  const title = gt`Sources in this conversation`;
  if (!supported || !allowed) return null;
  function close() {
    setOpen(false);
    reveal(null);
  }
  return (
    <>
      <SharedTooltipTrigger label={title} side="bottom" render={<span className="flex shrink-0" />}>
        <Toggle
          pressed={open}
          onPressedChange={setOpen}
          variant="ghost"
          size="sm"
          className="shrink-0 [-webkit-app-region:no-drag]"
          data-qh-sources-toggle=""
          aria-label={title}
        >
          <ListChecksIcon className="size-4" />
        </Toggle>
      </SharedTooltipTrigger>
      {open &&
        (inspect === null ? (
          <Report
            key={tick}
            onRefresh={() => setTick((t) => t + 1)}
            thread={thread}
            onClose={close}
            onReveal={reveal}
          />
        ) : (
          <QhInstructionDialog
            environmentId={thread.environmentId}
            threadId={thread.threadId}
            skill={inspect || undefined}
            onClose={close}
          />
        ))}
    </>
  );
}
