import { formatSelectedEffort } from "@t3tools/client-runtime/state/thread-execution";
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
}: {
  selection?: ModelSelection | null | undefined;
  model?: string | null | undefined;
  executed?: string | null | undefined;
  provider?: ServerProvider | undefined;
  label?: string | null | undefined;
}) {
  const gt = useGT();
  const slug = executed || selection?.model || model;
  const matching = selection?.model === slug ? selection : undefined;
  const descriptors = provider?.models.find((m) => m.slug === slug)?.capabilities
    ?.optionDescriptors;
  const effort = formatSelectedEffort(matching ?? undefined, descriptors);
  const modelText = (!executed && label) || slug || gt`Unknown model`;
  const effortText = effort
    ? Object.hasOwn(fallbackLabels, effort)
      ? fallbackLabels[effort]
      : effort
    : gt`Effort not reported`;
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
