import {
  REASONING_EFFORT_OPTION_IDS,
  type ProviderOptionSelection,
} from "@t3tools/contracts/model";
import { FavoriteData, type FavoriteFrame } from "@t3tools/contracts/qhFavorites";
import * as Schema from "effect/Schema";

export type FavoriteDevice = "desktop" | "laptop";
type Model = NonNullable<FavoriteData["models"]>[number];
type Preset = FavoriteData["presets"][number];
type Options = Preset["options"];
type Stored = Model & { readonly options: ReadonlyArray<ProviderOptionSelection> };
export type FavoriteConflict = { readonly desktop: FavoriteData; readonly laptop: FavoriteData };
const decode = Schema.decodeUnknownSync(FavoriteData);
const key = (ref: Model) => JSON.stringify([ref.instanceId, ref.model]);
const byKey = <T extends Model>(refs: ReadonlyArray<T>) =>
  new Map(refs.map((item) => [key(item), item]));
const speed = (id: string) => id === "serviceTier" || id === "fastMode";
const managed = (id: string) => speed(id) || REASONING_EFFORT_OPTION_IDS.includes(id);

export function favoriteData(
  models: FavoriteData["models"],
  stored: readonly Stored[],
  recommended: readonly Model[] = [],
): FavoriteData {
  // Only the initially visible favorites may carry a legacy preset. Ignore all other history.
  const items = models === null ? null : Array.from(byKey(models).values());
  const map = byKey(stored);
  const presets = (items ?? recommended).flatMap(({ instanceId, model }) => {
    const options = (map.get(key({ instanceId, model }))?.options ?? [])
      .filter(({ id }) => managed(id))
      .map(({ id, value }) => ({ id, value }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return options.length || models === null ? [{ instanceId, model, options }] : [];
  });
  return decode({
    models: items,
    presets: models === null && !presets.some((item) => item.options.length) ? [] : presets,
  });
}

// Never discard local provider choices outside the part managed by the favorites editor.
export function applyFavoriteData(
  value: FavoriteData,
  stored: readonly Stored[],
  previous: FavoriteData,
): readonly Stored[] {
  const updated = byKey(value.presets);
  const selected = byKey(
    value.models ?? [...(previous.models ?? previous.presets), ...value.presets],
  );
  const next: Stored[] = [];
  for (const item of stored) {
    const k = key(item);
    if (!selected.has(k)) {
      next.push(item);
      continue;
    }
    const other = item.options.filter(({ id }) => !managed(id));
    const options = [...other, ...(updated.get(k)?.options ?? [])];
    if (options.length) next.push({ ...item, options });
    updated.delete(k);
  }
  return [...next, ...updated.values()];
}

export function sameFavorites(a: FavoriteData | null, b: FavoriteData | null) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function merge(
  base: FavoriteData,
  desk: FavoriteData,
  lap: FavoriteData,
  prefer: FavoriteDevice,
): FavoriteData {
  if (sameFavorites(desk, base)) return lap;
  if (sameFavorites(lap, base)) return desk;
  const preferred = prefer === "desktop" ? desk : lap;
  if (!base.models && !desk.models && !lap.models) {
    const refs = (doc: FavoriteData) =>
      doc.presets.map(({ instanceId, model }) => ({ instanceId, model }));
    const names = refs(desk);
    if (!names.length || JSON.stringify(names) !== JSON.stringify(refs(lap))) return preferred;
    const asList = (doc: FavoriteData) => favoriteData(names, doc.presets);
    const merged = merge(asList(base), asList(desk), asList(lap), prefer);
    return favoriteData(null, merged.presets, names);
  }
  if (!base.models || !desk.models || !lap.models) return preferred;
  const all = byKey([...desk.models, ...lap.models]);
  const selections = (doc: FavoriteData) => {
    const presets = byKey(doc.presets);
    return new Map(
      doc.models?.map((model) => [key(model), presets.get(key(model))?.options ?? []]),
    );
  };
  const before = selections(base),
    left = selections(desk),
    right = selections(lap);
  const pick = (a: Options | undefined, b: Options | undefined, c: Options | undefined) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return c;
    if (JSON.stringify(a) === JSON.stringify(c)) return b;
    return prefer === "desktop" ? b : c;
  };
  const models: Model[] = [];
  const presets: Preset[] = [];
  for (const [k, ref] of all) {
    const a = before.get(k),
      b = left.get(k),
      c = right.get(k);
    const part = (o: Options | undefined, isSpeed: boolean) =>
      (o ?? []).filter(({ id }) => speed(id) === isSpeed);
    // Removal vs editing the same model needs a choice. Independent edits to effort
    // and speed can be kept even when another model in this batch conflicts.
    const options =
      b && c
        ? [false, true].flatMap((s) => pick(part(a, s), part(b, s), part(c, s)) ?? [])
        : pick(a, b, c);
    if (!options) continue;
    models.push(ref);
    if (options.length) presets.push({ ...ref, options });
  }
  return favoriteData(models, presets);
}

export function observeFavorites(
  device: FavoriteDevice,
  previous: FavoriteFrame | null,
  value: FavoriteData,
  newOrigin: () => string,
): FavoriteFrame {
  if (previous && sameFavorites(value, previous.value)) return previous;
  const start = previous ?? {
    desktop: 0,
    laptop: 0,
    common: null,
    desktopOrigin: device === "desktop" ? newOrigin() : null,
    laptopOrigin: device === "laptop" ? newOrigin() : null,
  };
  return { ...start, [device]: start[device] + 1, value };
}

type Decision =
  | { next: FavoriteFrame; conflict?: never }
  | { conflict: FavoriteConflict; next?: never };
export function reconcileFavorites(
  device: FavoriteDevice,
  local: FavoriteFrame,
  peer: FavoriteFrame,
  choice?: FavoriteDevice,
): Decision {
  const desk = device === "desktop" ? local : peer;
  const lap = device === "desktop" ? peer : local;
  const { desktopOrigin } = desk,
    { laptopOrigin } = lap;
  if (!desktopOrigin || !laptopOrigin) throw new Error("Missing favorite device identity");
  // Each side advances only its own counter. No comparison of wall clocks, even after sleep.
  const knows = (f: FavoriteFrame) =>
    f.desktopOrigin === desktopOrigin && f.laptopOrigin === laptopOrigin;
  const newer = (a: FavoriteFrame, b: FavoriteFrame) =>
    knows(a) &&
    a.desktop >= b.desktop &&
    a.laptop >= b.laptop &&
    (a.desktop > b.desktop || a.laptop > b.laptop);
  const joint = {
    desktopOrigin,
    laptopOrigin,
    desktop: Math.max(desk.desktop, lap.desktop),
    laptop: Math.max(desk.laptop, lap.laptop),
  };
  const settled = (value: FavoriteData): Decision => ({ next: { ...joint, value, common: value } });
  if (sameFavorites(desk.value, lap.value)) return settled(desk.value);
  if (newer(local, peer)) return { next: local };
  if (newer(peer, local)) return settled(peer.value);
  const base =
    knows(desk) && knows(lap) && sameFavorites(desk.common, lap.common) ? desk.common : null;
  const conflict: FavoriteConflict = base
    ? {
        desktop: merge(base, desk.value, lap.value, "desktop"),
        laptop: merge(base, desk.value, lap.value, "laptop"),
      }
    : { desktop: desk.value, laptop: lap.value };
  if (sameFavorites(conflict.desktop, conflict.laptop)) return settled(conflict.desktop);
  if (!choice) return { conflict };
  const value = conflict[choice];
  return { next: { ...joint, [device]: joint[device] + 1, value, common: value } };
}

export function sameFrame(a: FavoriteFrame | null, b: FavoriteFrame) {
  return (
    !!a &&
    a.desktop === b.desktop &&
    a.laptop === b.laptop &&
    a.desktopOrigin === b.desktopOrigin &&
    a.laptopOrigin === b.laptopOrigin &&
    sameFavorites(a.value, b.value) &&
    sameFavorites(a.common, b.common)
  );
}
