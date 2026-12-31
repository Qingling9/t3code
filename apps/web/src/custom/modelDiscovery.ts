import { type ModelRoutingCandidate } from "@t3tools/contracts/model";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts/server";
import { type ServerSettings } from "@t3tools/contracts/settings";

export type CatalogModel = ModelRoutingCandidate & {
  key: string;
  name: string;
  account: string;
};

export type DiscoveryState = {
  accounts: readonly string[];
  known: readonly string[];
  pending: readonly string[];
  /** Missing in old clients. Only carry forward discoveries they have not dismissed. */
  largePending?: readonly string[];
  checkedAt: number;
};

export function availableModels(
  providers: readonly ServerProvider[],
  settings: ServerSettings,
): CatalogModel[] {
  return providers.flatMap((p) => {
    if (
      !p.enabled ||
      !p.installed ||
      !isProviderAvailable(p) ||
      p.status === "error" ||
      p.status === "disabled" ||
      p.auth.status === "unauthenticated"
    )
      return [];
    const hidden = settings.providerModelPreferences?.[p.instanceId]?.hiddenModels;
    return p.models.flatMap((model) => {
      if (
        model.isLegacy ||
        model.isCustom ||
        hidden?.includes(model.slug) ||
        p.subProviders?.some((sub) => sub.name === model.subProvider && sub.unavailableReason)
      )
        return [];
      return [
        {
          key: JSON.stringify([p.instanceId, model.slug]),
          name: model.name || model.slug,
          account: p.displayName ?? p.instanceId,
          providerInstanceId: p.instanceId,
          model: model.slug,
        },
      ];
    });
  });
}

export function observeModels(
  state: DiscoveryState,
  models: readonly CatalogModel[],
  taskControls = false,
): DiscoveryState {
  const known = new Set(state.known);
  const pending = new Set(state.pending);
  const accounts = new Set(state.accounts);
  const largePending = new Set(state.largePending ?? state.pending);
  for (const model of models) {
    if (known.has(model.key)) continue;
    if (accounts.has(model.providerInstanceId)) {
      pending.add(model.key);
      if (taskControls) largePending.add(model.key);
    }
    known.add(model.key);
  }
  if (known.size === state.known.length && (!taskControls || state.largePending !== undefined))
    return state;
  for (const model of models) accounts.add(model.providerInstanceId);
  return {
    ...state,
    accounts: [...accounts],
    known: [...known],
    pending: [...pending],
    ...(taskControls ? { largePending: [...largePending] } : {}),
  };
}

export function reconcileDiscoveries(
  state: DiscoveryState,
  routing: ServerSettings["modelRouting"],
  taskControls: boolean,
): DiscoveryState {
  const unhandled = (
    items: readonly string[],
    priorities: readonly ModelRoutingCandidate[] | undefined,
  ) =>
    items.filter(
      (id) => !priorities?.some((c) => JSON.stringify([c.providerInstanceId, c.model]) === id),
    );
  const pending = unhandled(state.pending, routing?.general);
  const largePending = taskControls
    ? unhandled(state.largePending ?? state.pending, routing?.largeTask)
    : state.largePending;
  if (
    pending.length === state.pending.length &&
    largePending?.length === state.largePending?.length
  )
    return state;
  return { ...state, pending, ...(largePending ? { largePending } : {}) };
}

export function nextCheckDelay(checkedAt: number, hours: number, now: number): number | null {
  if (!hours) return null;
  return Math.max(0, Math.min(checkedAt, now) + hours * 3_600_000 - now);
}
