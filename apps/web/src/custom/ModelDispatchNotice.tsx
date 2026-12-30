import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { useAtomValue } from "@effect/atom-react";
import { environmentThreadShells } from "../state/threads";
import { useGT } from "gt-react";
import { useState } from "react";
import type { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ModelSuggestion } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { routingEffort } from "@t3tools/shared/modelRouting";
import { Button } from "../components/ui/button";
import { ModelEffortLabel } from "./ModelEffortLabel";

export function dispatchNotices(
  rows: readonly ThreadStructureVisibleTurnItem[],
  runId: RunId | null | undefined,
  hints: boolean,
) {
  const launchedIds: string[] = [];
  let suggestion: ModelSuggestion | undefined;
  if (runId) {
    for (let i = rows.length - 1; i >= 0; i--) {
      const item = rows[i]?.item;
      if (item?.type === "user_message" && item.runId && item.runId !== runId) break;
      if (
        !item ||
        item.runId !== runId ||
        item.type !== "dynamic_tool" ||
        item.status !== "completed"
      )
        continue;
      const tool = resolveT3McpToolId(item.toolName);
      if (tool !== "t3_thread_launch" && tool !== "create_threads" && tool !== "t3_suggest_model")
        continue;
      const result = compactDynamicToolOutput(item.output);
      if (!result || result.isError) continue;
      if (tool === "t3_suggest_model" && hints) suggestion ??= result.modelSuggestion;
      if (tool === "t3_thread_launch" && result.threadId && !result.status)
        launchedIds.push(result.threadId);
      if (tool === "create_threads")
        for (const entry of result.threads ?? []) {
          if (entry.threadId && !entry.status) launchedIds.push(entry.threadId);
        }
    }
  }
  return { launchedIds, suggestion };
}

type DispatchRow = Pick<
  OrchestrationV2Subagent,
  "modelSelection" | "model" | "executedModel" | "title" | "remoteChild"
> & { id: string; providerInstanceId?: ProviderInstanceId | undefined };

type ParentSelections = {
  runSelection?: ModelSelection | undefined;
  panelSelection?: ModelSelection | null | undefined;
};

export function LaunchedModelNotice({
  ids,
  environmentId,
  providers,
  ...parent
}: ParentSelections & {
  ids: readonly string[];
  environmentId: EnvironmentId;
  providers: readonly ServerProvider[];
}) {
  const threads = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const rows = threads.filter(
    (thread) => thread.environmentId === environmentId && ids.includes(thread.id),
  );
  return (
    <ModelDispatchNotice
      {...parent}
      tasks={rows.map((thread) => ({
        id: thread.id,
        title: thread.title,
        modelSelection: thread.modelSelection,
        model: thread.modelSelection?.model ?? null,
      }))}
      providers={providers}
    />
  );
}

export function ModelDispatchNotice({
  tasks,
  providers,
  runSelection,
  panelSelection,
}: ParentSelections & {
  tasks: readonly DispatchRow[];
  providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const first = tasks[0];
  if (!first) return null;
  const label = (task: DispatchRow) => {
    const instanceId = task.providerInstanceId ?? task.modelSelection?.instanceId;
    const slug = task.executedModel || task.modelSelection?.model || task.model;
    const provider = providers.find((item) => item.instanceId === instanceId);
    // A linked machine can have different option descriptors. Only reuse a display name
    // when the parent selected this exact model on the same provider.
    const parent = runSelection ?? panelSelection;
    const name =
      !task.remoteChild || (parent?.model === slug && parent?.instanceId === instanceId)
        ? provider?.models.find((item) => item.slug === slug)?.name
        : undefined;
    return (
      <ModelEffortLabel
        selection={task.modelSelection}
        runSelection={runSelection}
        panelSelection={panelSelection}
        dispatchInstanceId={instanceId}
        dispatchName={name}
        model={task.model}
        executed={task.executedModel}
        provider={task.remoteChild ? undefined : provider}
      />
    );
  };
  return (
    <div className="mb-1.5 min-w-0 px-1 text-xs text-muted-foreground">
      {tasks.length === 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{gt`Subagent`}</span>
          {label(first)}
        </div>
      ) : (
        <details>
          <summary className="cursor-pointer">
            {gt`Model routing`} · {gt`Models and effort for ${{ count: tasks.length }} tasks`}
          </summary>
          <div className="max-h-32 overflow-y-auto">
            {tasks.map((task, index) => (
              <div key={task.id} className="flex flex-wrap items-baseline gap-2 py-0.5">
                <span className="max-w-56 truncate">
                  {task.title || gt`Task ${{ number: index + 1 }}`}
                </span>
                {label(task)}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export function ModelSuggestionCard({
  suggestion,
  providers,
  current,
  disabledReason,
  onSelect,
  threadKey,
  runId,
}: {
  suggestion: ModelSuggestion;
  providers: readonly ServerProvider[];
  current: ModelSelection | null | undefined;
  disabledReason: (id: ProviderInstanceId, model: string) => string | null;
  onSelect: (
    id: ProviderInstanceId,
    model: string,
    options: { suggestedEffort?: { id: string; value: string } | undefined; exact: true },
  ) => void;
  threadKey: string;
  runId: RunId;
}) {
  const gt = useGT();
  const [dismissed, setDismissed] = useState(false);
  const key = `qh.model-hint.${threadKey}`;
  const [muted] = useState(() => {
    try {
      const value = window.sessionStorage.getItem(key);
      return value === "all" || value === runId;
    } catch {
      return false;
    }
  });
  const { providerInstanceId, model, effort, reason } = suggestion;
  const provider = providers.find((p) => p.instanceId === providerInstanceId);
  const candidate = provider?.models.find((m) => m.slug === model);
  if (
    !candidate ||
    !provider?.enabled ||
    !provider.installed ||
    provider.auth.status === "unauthenticated" ||
    provider.status === "error" ||
    provider.status === "disabled" ||
    muted ||
    dismissed
  )
    return null;
  const control = routingEffort(candidate);
  const choice = control?.options.find((o) => o.id === effort);
  if (effort && !choice) return null;
  if (
    current?.instanceId === providerInstanceId &&
    current.model === model &&
    (!effort || current.options?.some((o) => o.id === control?.id && o.value === effort))
  )
    return null;
  const block = disabledReason(providerInstanceId, model);
  const dismiss = (all: boolean) => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(key, all ? "all" : runId);
    } catch {
      /* Session storage can be unavailable. */
    }
  };
  return (
    <div className="mb-2 space-y-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs">
      <p className="font-medium">
        {gt`Suggested for this chat`} · {candidate.name} ·{" "}
        {provider.displayName ?? providerInstanceId}
        {choice && ` · ${choice.label}`}
      </p>
      <p className="text-muted-foreground">{reason}</p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="xs"
          disabled={!!block}
          title={block ?? undefined}
          onClick={() =>
            onSelect(providerInstanceId, model, {
              exact: true,
              suggestedEffort: choice && control ? { id: control.id, value: choice.id } : undefined,
            })
          }
        >{gt`Use next turn`}</Button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => dismiss(false)}
        >{gt`Keep current`}</Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => dismiss(true)}
        >{gt`Mute for this chat`}</Button>
      </div>
    </div>
  );
}
