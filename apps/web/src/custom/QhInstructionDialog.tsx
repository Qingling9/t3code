import { QhModeRules } from "./QhModeRules";
import type { EnvironmentId, ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { AgentToolsSkill } from "@t3tools/contracts/agentTools";
import type { QhInstructions } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { BookOpenTextIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogTitle,
  DialogDescription,
  DialogPopup,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { useStableCallback } from "../hooks/useStableCallback";
import { qhInstructionsRead } from "../state/orchestration";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { threadEnvironment } from "../state/threads";
import { useEnvironmentScope } from "../state/session";
import { qhChangeSkill, qhSkillDriverSupportsOverrides } from "./qhSkillSwitch";
import { useQhInspection } from "./useQhInspection";

type Tab = "skills" | "md" | "injection" | "hook" | "mode";
interface Props {
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  threadId?: ThreadId | null | undefined;
  onClose: () => void;
  onGlobal?: (() => void) | undefined;
  skill?: string | undefined;
}

export function QhInstructionDialog({
  environmentId,
  threadId,
  projectId,
  skill,
  onGlobal,
  onClose,
}: Props) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { allowed, supported } = useQhInspection(environmentId);
  const request = useAtomCommand(qhInstructionsRead, { reportFailure: false });
  const change = useOrchestrationCommand(threadEnvironment.setToolOverrides, {
    reportFailure: false,
  });
  const [tab, setTab] = useState<Tab>("skills");
  const [result, setResult] = useState<QhInstructions | null>(null);
  const [query, setQuery] = useState(skill?.split(":").at(-1) ?? "");
  const [status, setStatus] = useState<"loading" | "done" | "error">("loading");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const changing = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const read = useStableCallback(async () => {
    if (!allowed || !supported) return null;
    requestRef.current?.abort();
    const ctl = new AbortController();
    requestRef.current = ctl;
    setStatus("loading");
    const data = await request(
      { environmentId, input: threadId ? { threadId } : projectId ? { projectId } : {} },
      { signal: ctl.signal },
    );
    if (ctl.signal.aborted) return null;
    if (data._tag === "Failure") {
      setStatus("error");
      return null;
    }
    setStatus("done");
    setResult(data.value);
    return data.value;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- inspect only on explicit open, never refresh extensions in an inactive thread.
  useEffect(() => {
    if (allowed && supported) void read();
    return () => requestRef.current?.abort();
  }, [allowed, supported, read]);
  const focused = result?.providers.find((p) => p.id === result.providerId);
  const driver = focused?.driver;
  const editable =
    !!threadId && canOperate && qhSkillDriverSupportsOverrides(driver) && !result?.busy;
  const toggle = async (row: AgentToolsSkill) => {
    if (!threadId || !result || !editable || saving || changing.current || status !== "done")
      return;
    const next = qhChangeSkill(result.overrides, row);
    if (!next) return;
    changing.current = true;
    setSaving(true);
    setMessage("");
    try {
      const response = await change({ environmentId, input: { threadId, toolOverrides: next } });
      if (requestRef.current?.signal.aborted) return;
      if (response._tag === "Failure") {
        setMessage(gt`Could not change this skill. Wait for the run and open requests to finish.`);
        return;
      }
      const verified = await read();
      const updated = verified?.skills.find((s) => s.name.toLowerCase() === row.name.toLowerCase());
      if (!updated || updated.enabled === row.enabled) {
        setMessage(gt`Could not verify the change. Refresh to check this thread.`);
        return;
      }
      setMessage(
        updated.enabled
          ? gt`Restored in this thread.`
          : gt`Disabled for future turns in this thread. Existing messages stay visible.`,
      );
    } finally {
      changing.current = false;
      setSaving(false);
    }
  };
  const categories = [
    ["skills", "Skills"],
    ["md", "MD"],
    ["injection", gt`Extra instructions`],
    ["hook", "Hooks"],
    ...(window.desktopBridge?.qhModeRules ? [["mode", gt`Qingling mode`] as const] : []),
  ] as const;
  const descriptions: Record<string, string> = {
    threadTitleInstructions: gt`Thread naming`,
    reviewGuideInstructions: gt`Code review`,
    branchNameInstructions: gt`Branch naming`,
    sourceControlWritingStyle: gt`Source control writing`,
  };
  const needle = query.trim().toLowerCase();
  const visible = (result?.skills ?? [])
    .filter((s) => !needle || (s.name + " " + (s.description ?? "")).toLowerCase().includes(needle))
    .toSorted(
      (a, b) => Number(b.name.toLowerCase() === needle) - Number(a.name.toLowerCase() === needle),
    );
  const merged = new Map<
    string,
    { key: string; item: QhInstructions["entries"][number]; count: number }
  >();
  for (const item of result?.entries ?? []) {
    if (item.category !== tab) continue;
    const key = JSON.stringify([item.source, item.label, tab === "hook" ? item.text : null]);
    const old = merged.get(key);
    if (old) old.count++;
    else merged.set(key, { key, item, count: 1 });
  }
  const rows = [...merged.values()];
  const noSwitch = !threadId
    ? gt`Open a conversation to change skills just for that thread.`
    : !canOperate
      ? gt`This connection cannot change threads.`
      : result?.busy
        ? gt`You can switch skills after the current work and pending requests finish.`
        : !qhSkillDriverSupportsOverrides(driver)
          ? gt`The current provider has no verified per-thread switch.`
          : null;
  const title = gt`Instructions & extensions`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <BookOpenTextIcon className="size-5 text-muted-foreground" />
              {title}
            </span>
          </DialogTitle>
          <DialogDescription>
            <span className="line-clamp-1">
              {[focused?.name, result?.title].filter(Boolean).join(" · ") ||
                gt`Current environment`}
            </span>
          </DialogDescription>
          <div className="mt-1 flex flex-wrap items-center gap-1" data-qh-instruction-tabs="">
            {categories.map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={key === tab ? "secondary" : "ghost"}
                aria-pressed={key === tab}
                data-qh-source={key}
                onClick={() => setTab(key)}
              >
                {label}
              </Button>
            ))}
            {allowed && supported && tab !== "mode" && (
              <Button
                className="ms-auto"
                size="icon-sm"
                variant="ghost"
                disabled={status === "loading" || saving}
                aria-label={gt`Refresh`}
                onClick={() => {
                  setMessage("");
                  void read();
                }}
              >
                <RefreshCwIcon className="size-4" />
              </Button>
            )}
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm" data-qh-inspect="">
            {tab === "mode" ? (
              <QhModeRules />
            ) : !supported ? (
              <p>{gt`This environment has not reported QH inspection support.`}</p>
            ) : !allowed ? (
              <p>{gt`Environment maintenance and file access are required.`}</p>
            ) : (
              <>
                {status === "loading" && (
                  <p
                    role="status"
                    className="text-muted-foreground"
                  >{gt`Reading this environment…`}</p>
                )}
                {status === "error" && (
                  <p
                    role="alert"
                    className="text-destructive"
                  >{gt`Could not refresh these records.`}</p>
                )}
                {result?.partial && (
                  <p className="text-xs text-muted-foreground">{gt`Some sources did not respond. This list is incomplete.`}</p>
                )}
                {result &&
                  (tab === "skills" ? (
                    <>
                      <Input
                        aria-label={gt`Find a skill`}
                        placeholder={gt`Find a skill`}
                        value={query}
                        onChange={(event) => setQuery(event.currentTarget.value)}
                      />
                      <div className="grid gap-1 text-xs leading-relaxed text-muted-foreground">
                        <p>{gt`Available skills are not necessarily loaded. The conversation marks recorded uses.`}</p>
                        {noSwitch && <p>{noSwitch}</p>}
                        {message && (
                          <p role="status" className="font-medium text-foreground">
                            {message}
                          </p>
                        )}
                      </div>
                      {!visible.length && <p>{gt`No matching skills in this environment.`}</p>}
                      <ul className="grid divide-y divide-border">
                        {visible.map((row) => {
                          const list = result.providers.filter((p) =>
                            row.providers.some((id) => id === p.id),
                          );
                          const local = list.some((p) => p.id === focused?.id);
                          const allowedChange =
                            local && editable && !!qhChangeSkill(result.overrides, row);
                          return (
                            <li
                              key={row.name}
                              data-qh-skill={row.name}
                              className="grid min-w-0 gap-1.5 py-3"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="flex-1 font-medium wrap-anywhere">{row.name}</span>
                                {allowedChange && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={status !== "done" || saving}
                                    onClick={() => void toggle(row)}
                                  >
                                    {row.enabled
                                      ? gt`Disable in this thread`
                                      : gt`Enable in this thread`}
                                  </Button>
                                )}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {list.map((p) => p.name).join(" · ")}
                                {local && qhSkillDriverSupportsOverrides(driver)
                                  ? row.enabled
                                    ? gt` · Enabled`
                                    : gt` · Disabled`
                                  : null}
                              </div>
                              {row.description && (
                                <details>
                                  <summary className="cursor-pointer text-xs text-muted-foreground">{gt`Description`}</summary>
                                  <p className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere">
                                    {row.description}
                                  </p>
                                </details>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  ) : (
                    <>
                      <div className="text-xs leading-relaxed text-muted-foreground">
                        {tab === "hook"
                          ? gt`Hook registrations and local configuration. Commands and credentials are hidden. Registration does not prove execution.`
                          : tab === "md"
                            ? gt`Files found in the current workspace and home folders. Their presence does not prove they were loaded.`
                            : gt`Additional user settings, including task-specific prompts. They do not apply to every message.`}
                      </div>
                      {tab === "md" && onGlobal && (
                        <Button
                          variant="outline"
                          className="justify-self-start"
                          size="sm"
                          onClick={onGlobal}
                        >{gt`Edit global AGENTS.md`}</Button>
                      )}
                      {!rows.length && (
                        <p>{gt`No entries were reported by the sources checked.`}</p>
                      )}
                      {rows.map(({ item, key, count }) => (
                        <details
                          className="min-w-0 rounded-xl border border-border px-3 py-2.5"
                          key={key}
                        >
                          <summary className="cursor-pointer wrap-anywhere">
                            <span className="font-medium">
                              {Object.hasOwn(descriptions, item.label)
                                ? descriptions[item.label]
                                : item.label}
                            </span>
                            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                              {item.source}
                              {count > 1 && " × " + count}
                              {tab === "hook" ? " · " + item.text : null}
                            </span>
                          </summary>
                          {tab !== "hook" ? (
                            <div className="mt-2 border-t border-border pt-2 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">
                              {item.text || gt`Empty file`}
                            </div>
                          ) : (
                            <p className="mt-2 text-sm select-text">{item.text}</p>
                          )}
                          {item.clipped && (
                            <p className="mt-1 text-xs text-muted-foreground">{gt`Preview truncated`}</p>
                          )}
                        </details>
                      ))}
                    </>
                  ))}
              </>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
