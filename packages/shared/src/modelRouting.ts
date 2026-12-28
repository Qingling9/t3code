import {
  REASONING_EFFORT_OPTION_IDS,
  type ModelRoutingCandidate,
  type SelectProviderOptionDescriptor,
} from "@t3tools/contracts/model";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { selectableProviderOptionChoices } from "./model.ts";

// A wildcard stands for one version, never for a different family or a preview suffix.
export function routingModel(models: readonly ServerProviderModel[], pattern: string) {
  const [prefix, suffix] = pattern.split("*");
  if (suffix === undefined) {
    return (
      models.find((model) => model.slug === pattern) ??
      models.find((model) => model.aliases?.includes(pattern))
    );
  }
  if (!prefix || pattern.indexOf("*") !== pattern.lastIndexOf("*")) return undefined;
  return models
    .filter(
      ({ slug, isLegacy, isCustom }) =>
        !isLegacy &&
        !isCustom &&
        slug.startsWith(prefix) &&
        slug.endsWith(suffix) &&
        /^\d+(?:[.-]\d+)*$/.test(slug.slice(prefix.length, slug.length - suffix.length)),
    )
    .sort((a, b) => b.slug.localeCompare(a.slug, "en", { numeric: true }))[0];
}

export function routingEffort(model: ServerProviderModel) {
  const descriptors = model.capabilities?.optionDescriptors ?? [];
  const select =
    descriptors.find(
      (d): d is SelectProviderOptionDescriptor => d.type === "select" && d.role === "reasoning",
    ) ??
    descriptors.find(
      (d): d is SelectProviderOptionDescriptor =>
        d.type === "select" && d.role !== "mode" && REASONING_EFFORT_OPTION_IDS.includes(d.id),
    );
  if (!select) return undefined;
  return {
    id: select.id,
    options: selectableProviderOptionChoices(select),
  };
}

export function routingTarget(provider: ServerProvider, candidate: ModelRoutingCandidate) {
  const model = routingModel(provider.models, candidate.model);
  if (
    !model ||
    provider.subProviders?.some(
      (backend) => backend.name === model.subProvider && backend.unavailableReason,
    )
  )
    return null;
  const control = routingEffort(model);
  const target = { providerInstanceId: provider.instanceId, model: model.slug };
  if (candidate.effort !== undefined) {
    if (!control?.options.some((level) => level.id === candidate.effort)) return null;
    return { target: { ...target, options: { [control.id]: candidate.effort } } };
  }
  if (!control?.options.length) return { target };
  return {
    target,
    effort: {
      id: control.id,
      levels: Object.fromEntries(
        control.options.map((level) => [
          level.id,
          (level.description || level.label).slice(0, 120),
        ]),
      ),
    },
  };
}
