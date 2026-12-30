import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { readEnvironmentProviders } from "../state/environments";
import { readEnvironmentSettings } from "../hooks/useSettings";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "../providerInstances";
import { getAppModelOptionsForInstance, type AppModelOption } from "../modelSelection";

interface FavoriteModelRef {
  readonly instanceId: string;
  readonly model: string;
}

const PREFERRED_DEFAULT_MODELS = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gemini-4-neon",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
];

export function buildDefaultFavorites(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>,
): readonly FavoriteModelRef[] {
  const availableEntries = entries.filter((entry) => entry.enabled && entry.isAvailable);
  const picked: FavoriteModelRef[] = [];
  const seen = new Set<string>();

  for (const slug of PREFERRED_DEFAULT_MODELS) {
    if (picked.length >= 4) break;
    for (const entry of availableEntries) {
      const models = modelOptionsByInstance.get(entry.instanceId) ?? [];
      if (models.some((m) => m.slug === slug && !m.isUnavailable)) {
        const key = `${entry.instanceId}:${slug}`;
        if (!seen.has(key)) {
          seen.add(key);
          picked.push({ instanceId: entry.instanceId, model: slug });
          break;
        }
      }
    }
  }

  if (picked.length < 4) {
    for (const entry of availableEntries) {
      if (picked.length >= 4) break;
      const models = modelOptionsByInstance.get(entry.instanceId) ?? [];
      const first = models.find((m) => !m.isUnavailable);
      if (first) {
        const key = `${entry.instanceId}:${first.slug}`;
        if (!seen.has(key)) {
          seen.add(key);
          picked.push({ instanceId: entry.instanceId, model: first.slug });
        }
      }
    }
  }
  return picked;
}

// Recover the visible pre-sync defaults once from this machine, never from an open conversation.
export function localDefaults(id: EnvironmentId) {
  const providers = readEnvironmentProviders(id);
  if (!providers?.length) return [];
  const entries = deriveProviderInstanceEntries(providers);
  const settings = readEnvironmentSettings(id);
  return buildDefaultFavorites(
    entries,
    new Map(entries.map((e) => [e.instanceId, getAppModelOptionsForInstance(settings, e)])),
  );
}
