import {
  getDescriptorStringValue,
  isReasoningSelect,
  selectableProviderOptionChoices,
  serviceTierSpeed,
} from "@t3tools/client-runtime/model-traits";
import { ProviderOptionSelection, REASONING_EFFORT_OPTION_IDS } from "@t3tools/contracts/model";
import { usesChatGptSharing } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";

import { getTraitsSectionVisibility } from "../components/chat/TraitsPicker";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  getLocalStorageItem,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import type { ProviderInstanceEntry } from "../providerInstances";

const presetKey = "qh.favoritePresets.v1";
const identity = { instanceId: Schema.String, model: Schema.String };
export const favoriteList = Schema.NullOr(Schema.Array(Schema.Struct(identity)));
const presets = Schema.Array(
  Schema.Struct({ ...identity, options: Schema.Array(ProviderOptionSelection) }),
);
type Presets = typeof presets.Type;
export type FavoritePick = {
  readonly managedIds: readonly string[];
  readonly options: readonly ProviderOptionSelection[];
};

function initialPresets(): Presets {
  try {
    const stored = getLocalStorageItem(presetKey, presets);
    if (stored) return stored;
  } catch {
    // An unreadable setting must not cause later conversation edits to become new defaults.
    return [];
  }
  // Older releases remembered names only. Capture the pre-upgrade per-model choices once.
  const prior = useComposerDraftStore.getState().stickyOptionsByModelByProvider;
  return Object.entries(prior).flatMap(([instanceId, models]) =>
    Object.entries(models ?? {}).flatMap(([model, choices]) => {
      const options = (choices ?? []).filter(
        ({ id }) =>
          REASONING_EFFORT_OPTION_IDS.includes(id) || id === "serviceTier" || id === "fastMode",
      );
      return options.length ? [{ instanceId, model, options }] : [];
    }),
  );
}

export function useFavoritePresets() {
  const [initial] = useState(initialPresets);
  const [saved, setSaved] = useLocalStorage(presetKey, initial, presets);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist the one-time legacy snapshot even if the editor is never opened. Other windows may finish first.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(presetKey) === null) {
        writeLocalStorageValue(presetKey, initial, initial, presets, { keepRejected: true });
      }
    } catch {
      // The in-memory snapshot remains stable while storage is unavailable.
    }
  }, [initial]);
  return {
    get: (instanceId: string, model: string) =>
      saved.find((entry) => entry.instanceId === instanceId && entry.model === model)?.options,
    save: (instanceId: string, model: string, { options, managedIds }: FavoritePick) =>
      setSaved((previous) => {
        // A provider can temporarily hide speed while sharing limits apply.
        // An edit to a visible field must not discard an unavailable one.
        const prior = previous.find(
          (entry) => entry.instanceId === instanceId && entry.model === model,
        );
        const retained = prior?.options.filter(({ id }) => !managedIds.includes(id)) ?? [];
        return [
          ...previous.filter((entry) => entry !== prior),
          { instanceId, model, options: [...retained, ...options] },
        ];
      }),
    reset: () => setSaved([]),
  };
}

// Never use a live thread, its prompt or its reported settings to resolve a shortcut.
// Revalidate each option against the target provider, including after catalog changes.
export function resolveFavorite(
  entry: ProviderInstanceEntry,
  model: string,
  stored?: readonly ProviderOptionSelection[],
) {
  const traits = getTraitsSectionVisibility({
    provider: entry.driverKind,
    models: entry.models,
    model,
  });
  const effort = traits.selectDescriptors.find(isReasoningSelect);
  const levels = effort ? selectableProviderOptionChoices(effort) : [];
  const selection = (id: string) => stored?.find((item) => item.id === id)?.value;
  const effortValue = effort ? selection(effort.id) : undefined;
  const level =
    levels.find((item) => item.id === effortValue) ??
    levels.find((item) => item.id === getDescriptorStringValue(effort ?? null)) ??
    levels.find((item) => item.isDefault);
  const sharing = usesChatGptSharing(entry.snapshot);
  const tier = !sharing ? traits.selectDescriptors.find((d) => d.id === "serviceTier") : undefined;
  const speeds = tier
    ? selectableProviderOptionChoices(tier).filter(
        (item) => item.id === "default" || serviceTierSpeed(item),
      )
    : [];
  const speedOption = !sharing && !tier ? traits.fastModeDescriptor : null;
  const defaultTier = speeds.find((item) => item.id === "default");
  const tierValue = tier ? selection(tier.id) : undefined;
  const selectedTier =
    defaultTier &&
    (speeds.find((item) => item.id === tierValue) ??
      speeds.find((item) => item.id === getDescriptorStringValue(tier ?? null)) ??
      defaultTier);
  const fastValue = speedOption ? selection(speedOption.id) : undefined;
  const fast = typeof fastValue === "boolean" ? fastValue : speedOption?.currentValue === true;
  const speed = selectedTier ? serviceTierSpeed(selectedTier) : speedOption && fast ? "fast" : null;
  const options: ProviderOptionSelection[] = [];
  const managedIds: string[] = [];
  if (effort && levels.length) {
    managedIds.push(effort.id);
    if (level) options.push({ id: effort.id, value: level.id });
  }
  if (tier && selectedTier) {
    managedIds.push(tier.id);
    options.push({ id: tier.id, value: selectedTier.id });
  } else if (speedOption) {
    managedIds.push(speedOption.id);
    options.push({ id: speedOption.id, value: fast });
  }
  const pick: FavoritePick = { managedIds, options };
  return {
    level,
    levels,
    speed,
    speeds,
    selectedTier,
    pick,
    effortId: effort?.id,
    speedId: selectedTier ? tier?.id : speedOption?.id,
  };
}
