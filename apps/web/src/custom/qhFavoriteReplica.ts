import { randomUUID } from "../lib/utils";
import {
  sameFrame,
  applyFavoriteData,
  favoriteData,
  observeFavorites,
  sameFavorites,
  type FavoriteDevice,
} from "@t3tools/client-runtime/qh-favorites";
import { FavoriteFrame, type FavoritePair } from "@t3tools/contracts/qhFavorites";
import * as Schema from "effect/Schema";
import {
  getLocalStorageItem,
  setLocalStorageItem,
  writeLocalStorageValue,
  subscribeLocalStorageKey,
} from "../hooks/useLocalStorage";
import { favoriteList, listKey, presetKey, presets } from "./qhFavoriteKeys";

const checkpoint = Schema.Struct({
  frame: FavoriteFrame,
  pending: Schema.optionalKey(
    Schema.Struct({ list: favoriteList, saved: presets, next: FavoriteFrame }),
  ),
});

function readLocal(recommendations: () => NonNullable<typeof favoriteList.Type>) {
  const saved = getLocalStorageItem(presetKey, presets);
  if (!saved) return null;
  const list = getLocalStorageItem(listKey, favoriteList);
  return {
    list,
    saved,
    value: favoriteData(list, saved, !list && saved.length ? recommendations() : []),
  };
}

function replaceLocal(list: typeof favoriteList.Type, saved: typeof presets.Type) {
  writeLocalStorageValue(presetKey, saved, [], presets);
  if (JSON.stringify(getLocalStorageItem(presetKey, presets)) !== JSON.stringify(saved))
    throw new Error("Unable to store favorite presets");
  writeLocalStorageValue(listKey, list, null, favoriteList);
  if (JSON.stringify(getLocalStorageItem(listKey, favoriteList)) !== JSON.stringify(list))
    throw new Error("Unable to store favorite models");
}

export function watchFavorites(update: () => void) {
  const names = subscribeLocalStorageKey(listKey, update);
  const options = subscribeLocalStorageKey(presetKey, update);
  return () => {
    names();
    options();
  };
}

export function favoriteReplica(
  pair: FavoritePair,
  device: FavoriteDevice,
  recommendations: () => NonNullable<typeof favoriteList.Type> = () => [],
) {
  const id = "qh.favoriteSync.v1." + JSON.stringify([pair.desktop, pair.laptop, device]);
  const save = (frame: FavoriteFrame) => setLocalStorageItem(id, { frame }, checkpoint);
  const current = () => {
    const stored = getLocalStorageItem(id, checkpoint);
    const local = readLocal(() => {
      if (stored?.pending) return stored.pending.next.value.presets;
      if (stored?.frame.value.presets.length) return stored.frame.value.presets;
      return recommendations();
    });
    if (!local) return null;
    if (stored?.pending) {
      // Complete an interrupted two-key write only if it still matches the staged values.
      const { list, saved, next } = stored.pending;
      const target = applyFavoriteData(next.value, saved, stored.frame.value);
      if (sameFavorites(local.value, next.value)) {
        save(next);
        return next;
      }
      if (
        JSON.stringify(local.list) !== JSON.stringify(list) ||
        (JSON.stringify(local.saved) !== JSON.stringify(saved) &&
          JSON.stringify(local.saved) !== JSON.stringify(target))
      ) {
        // A subsequent manual edit takes precedence; start a fresh comparison.
        const fresh = observeFavorites(device, null, local.value, () => randomUUID());
        save(fresh);
        return fresh;
      }
      replaceLocal(next.value.models, target);
      save(next);
      return next;
    }
    const frame = observeFavorites(device, stored?.frame ?? null, local.value, () => randomUUID());
    if (frame !== stored?.frame) save(frame);
    return frame;
  };
  const commit = (previous: FavoriteFrame, next: FavoriteFrame) => {
    const check = current();
    if (!sameFrame(check, previous)) return false;
    if (sameFrame(previous, next)) return true;
    if (!sameFavorites(previous.value, next.value)) {
      const local = readLocal(() => previous.value.presets);
      if (!local || !sameFavorites(local.value, previous.value)) return false;
      const { list, saved } = local;
      const target = applyFavoriteData(next.value, saved, previous.value);
      setLocalStorageItem(id + ".backup", { list, saved }, backup);
      setLocalStorageItem(id, { frame: previous, pending: { list, saved, next } }, checkpoint);
      replaceLocal(next.value.models, target);
    }
    save(next);
    return true;
  };
  return { current, commit };
}
const backup = Schema.Struct({ list: favoriteList, saved: presets });
