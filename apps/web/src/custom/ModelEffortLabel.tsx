import { resolveModelEffort } from "./resolveModelEffort";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";

// Keep raw model identifiers legible when the provider's label isn't available.
const fallbackLabels: Readonly<Record<string, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
};

export function ModelEffortLabel({
  selection,
  model,
  executed,
  provider,
  label,
  runSelection,
  panelSelection,
  dispatchInstanceId,
  dispatchName,
}: {
  runSelection?: ModelSelection | undefined;
  panelSelection?: ModelSelection | null | undefined;
  dispatchInstanceId?: ModelSelection["instanceId"] | undefined;
  dispatchName?: string | undefined;
  selection?: ModelSelection | null | undefined;
  model?: string | null | undefined;
  executed?: string | null | undefined;
  provider?: ServerProvider | undefined;
  label?: string | null | undefined;
}) {
  const gt = useGT();
  const slug = executed || selection?.model || model;
  const catalogModel = provider?.models.find((item) => item.slug === slug);
  const { effort, source } = resolveModelEffort({
    slug,
    selection,
    runSelection,
    panelSelection,
    dispatchInstanceId,
    descriptors: catalogModel?.capabilities?.optionDescriptors,
  });
  const modelText = (!executed && label) || dispatchName || slug || gt`Unknown model`;
  const level = effort && Object.hasOwn(fallbackLabels, effort) ? fallbackLabels[effort] : effort;
  const effortText = !level
    ? gt`Effort not reported`
    : source === "run"
      ? gt`Parent turn selected ${{ level }}`
      : source === "panel"
        ? gt`Panel selection: ${{ level }}`
        : level;
  return (
    <SharedTooltipTrigger
      render={<span className="inline-flex min-w-0 max-w-full items-baseline gap-1" />}
      label={`${slug ?? modelText} · ${effortText}`}
    >
      <span className="max-w-44 truncate">{modelText}</span>
      <span className="shrink-0 text-muted-foreground">· {effortText}</span>
    </SharedTooltipTrigger>
  );
}
