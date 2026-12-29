import type {
  ProviderOptionChoice,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
  isClaudeUltrathinkPrompt,
} from "@t3tools/shared/model";
import { DEFAULT_MODEL } from "@t3tools/contracts/model";
import type { ServerProvider } from "@t3tools/contracts/server";
import { routingEffort } from "@t3tools/shared/modelRouting";
import { selectableProviderOptionChoices } from "@t3tools/shared/model";
import { exhaustedUsageWindow, usesChatGptSharing } from "@t3tools/shared/usageLimits";
import { REASONING_EFFORT_OPTION_IDS } from "./state/threadExecution.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export { selectableProviderOptionChoices } from "@t3tools/shared/model";

/** The model's reasoning control: a known effort id, or a select its agent marked as reasoning. */
export function isReasoningControl(descriptor: ProviderOptionDescriptor): boolean {
  return (
    (descriptor.type === "select" && descriptor.role === "reasoning") ||
    REASONING_EFFORT_OPTION_IDS.includes(descriptor.id)
  );
}

export function isReasoningSelect(
  descriptor: ProviderOptionDescriptor,
): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> {
  return descriptor.type === "select" && isReasoningControl(descriptor);
}

export function replaceDescriptorCurrentValue(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  descriptorId: string,
  currentValue: string | boolean | undefined,
): ReadonlyArray<ProviderOptionDescriptor> {
  return descriptors.map((descriptor) =>
    descriptor.id !== descriptorId
      ? descriptor
      : descriptor.type === "boolean"
        ? {
            ...descriptor,
            ...(typeof currentValue === "boolean" ? { currentValue } : {}),
          }
        : {
            ...descriptor,
            ...(typeof currentValue === "string" ? { currentValue } : {}),
          },
  );
}

export function getDescriptorStringValue(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> | null,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
): string | null {
  if (!descriptor) {
    return null;
  }
  const value = getProviderOptionCurrentValue(descriptor, selection, reportedSelection);
  return typeof value === "string" ? value : null;
}

export function getPromptControlledTraits(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  prompt: string,
  allowPromptInjectedEffort = true,
) {
  const primarySelectDescriptor =
    descriptors.find((descriptor) => descriptor.type === "select") ?? null;
  const ultrathinkPromptControlled =
    allowPromptInjectedEffort &&
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    isClaudeUltrathinkPrompt(prompt);
  const ultrathinkInBodyText =
    ultrathinkPromptControlled && isClaudeUltrathinkPrompt(prompt.replace(/^Ultrathink:\s*/i, ""));
  return { primarySelectDescriptor, ultrathinkPromptControlled, ultrathinkInBodyText };
}

export function getTraitSelectChange(
  selected: ReturnType<typeof getPromptControlledTraits> & {
    descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  },
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
  prompt: string,
  value: string,
) {
  if (!value || descriptor.promptInjectedValues?.includes(value)) return null;
  const isPrimary = descriptor.id === selected.primarySelectDescriptor?.id;
  if (isPrimary && selected.ultrathinkInBodyText) return null;
  return {
    prompt:
      isPrimary && selected.ultrathinkPromptControlled
        ? prompt.replace(/^Ultrathink:\s*/i, "")
        : prompt,
    modelOptions: buildProviderOptionSelectionsFromDescriptors(
      replaceDescriptorCurrentValue(selected.descriptors, descriptor.id, value),
    ),
  };
}

/** Custom model presets store translated labels. Providers can also give a named tier their own id. */
export function serviceTierSpeed(
  option: ProviderOptionChoice | undefined,
): "fast" | "ultrafast" | null {
  if (!option || option.id === "default") return null;
  if (option.id === "ultrafast") return "ultrafast";
  if (option.id === "fast" || option.id === "priority") return "fast";
  return option.label === "Fast" ? "fast" : option.label === "Ultrafast" ? "ultrafast" : null;
}

// Rank numeric releases, not dates, aliases or experimental variants. For the same release
// prefer the main GPT family on Codex over a similarly named model on a different backend.
export function quickThreadModelSelection(
  providers: readonly ServerProvider[],
  now: number,
): ModelSelection | null {
  const candidates = providers.flatMap((provider) =>
    provider.models.flatMap((model) => {
      const match = /^gpt-(\d+(?:\.\d+)?)(?:-([a-z]+))?$/i.exec(model.slug);
      if (
        !match ||
        model.isCustom ||
        model.isLegacy ||
        /^(?:preview|experimental|latest|chat|realtime|audio|image|search)$/i.test(
          match[2] ?? "",
        ) ||
        provider.subProviders?.some(
          (sub) => sub.name === model.subProvider && sub.unavailableReason,
        ) ||
        exhaustedUsageWindow(provider, now, model.slug)
      )
        return [];
      const version = match[1]!;
      const priority =
        (provider.driver === "codex" ? 8 : 0) +
        (model.slug === DEFAULT_MODEL ? 4 : 0) +
        (!match[2] || match[2] === "astra" ? 2 : 0) +
        (model.isDefault ? 1 : 0);
      return [{ provider, model, version, priority }];
    }),
  );
  const best = candidates.sort(
    (a, b) =>
      b.version.localeCompare(a.version, "en", { numeric: true }) || b.priority - a.priority,
  )[0];
  if (!best) return null;
  const { provider, model } = best;
  const options: ProviderOptionSelection[] = [];
  const effort = routingEffort(model);
  if (effort) {
    const levels = effort.options.filter(({ id }) => id !== "auto" && id !== "default");
    const lowest =
      ["none", "minimal", "low", "medium", "high", "xhigh", "max", "persistent"].find((id) =>
        levels.some((level) => level.id === id),
      ) ?? levels[0]?.id;
    if (lowest) options.push({ id: effort.id, value: lowest });
  }
  if (!usesChatGptSharing(provider)) {
    const descriptors = model.capabilities?.optionDescriptors ?? [];
    const tier = descriptors.find(({ id }) => id === "serviceTier");
    const fast =
      tier?.type === "select"
        ? selectableProviderOptionChoices(tier).find(
            (option) => serviceTierSpeed(option) === "fast",
          )
        : undefined;
    if (fast) options.push({ id: "serviceTier", value: fast.id });
    else if (descriptors.some(({ type, id }) => type === "boolean" && id === "fastMode")) {
      options.push({ id: "fastMode", value: true });
    }
  }
  return {
    instanceId: provider.instanceId,
    model: model.slug,
    ...(options.length ? { options } : {}),
  };
}

export function buildTraitsTriggerDisplay(
  input: {
    descriptors: ReadonlyArray<ProviderOptionDescriptor>;
    primarySelectDescriptorId: string | null;
    ultrathinkPromptControlled: boolean;
    modelSelection?: ModelSelection | null;
    reportedModelSelection?: ModelSelection | null | undefined;
  },
  resolve: M = mSource,
): {
  label: string;
  speedIcon: "fast" | "ultrafast" | null;
  ultracode: boolean;
} {
  let speedIcon: "fast" | "ultrafast" | null = null;
  let speedLabel: string | null = null;
  let reasoningLabelIndex = -1;
  let ultracodeLabelIndex = -1;
  const labels: Array<string> = [];
  for (const descriptor of input.descriptors) {
    if (descriptor.id === "fastMode" && descriptor.type === "boolean") {
      speedIcon = descriptor.currentValue === true ? "fast" : null;
      speedLabel = speedIcon ? "Fast" : resolve(msg({ context: "model speed tier" })`Normal`);
      continue;
    }
    if (descriptor.id === "ultracode" && descriptor.type === "boolean") {
      if (descriptor.currentValue === true) {
        ultracodeLabelIndex = labels.length;
        labels.push(descriptor.label);
      }
      continue;
    }
    if (descriptor.id === "serviceTier" && descriptor.type === "select") {
      const currentValue = getProviderOptionCurrentValue(descriptor);
      const choice = descriptor.options.find(({ id }) => id === currentValue);
      const speed = serviceTierSpeed(choice);
      if (speed || (currentValue === "default" && descriptor.options.some(serviceTierSpeed))) {
        speedIcon = speed;
        speedLabel = choice?.label ?? resolve(msg({ context: "model speed tier" })`Normal`);
        continue;
      }
    }
    const label =
      input.ultrathinkPromptControlled && descriptor.id === input.primarySelectDescriptorId
        ? "Ultrathink"
        : descriptor.type === "boolean"
          ? descriptor.currentValue === true
            ? resolve(msg`${{ label: descriptor.label }} On`)
            : resolve(msg`${{ label: descriptor.label }} Off`)
          : (getProviderOptionCurrentLabel(
              descriptor,
              input.modelSelection,
              input.reportedModelSelection,
            ) ?? (descriptor.id === "thinking" ? descriptor.label : null));
    if (typeof label === "string" && label.length > 0) {
      if (reasoningLabelIndex === -1 && isReasoningSelect(descriptor)) {
        reasoningLabelIndex = labels.length;
      }
      labels.push(label);
    }
  }

  const ultracode = ultracodeLabelIndex >= 0;
  if (labels.length === 0 && speedLabel !== null) {
    return { label: speedLabel, speedIcon, ultracode };
  }
  if (speedIcon && speedLabel) {
    if (reasoningLabelIndex >= 0) {
      labels[reasoningLabelIndex] = `${labels[reasoningLabelIndex]} ${speedLabel}`;
    } else {
      labels.push(speedLabel);
    }
  }
  return { label: labels.join(" · "), speedIcon, ultracode };
}
