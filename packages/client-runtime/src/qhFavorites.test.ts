import { expect, it } from "vite-plus/test";
import type { FavoriteData, FavoriteFrame } from "@t3tools/contracts/qhFavorites";
import {
  applyFavoriteData,
  favoriteData,
  observeFavorites,
  reconcileFavorites,
} from "./qhFavorites.ts";

const a = { instanceId: "provider-one", model: "a" };
const b = { instanceId: "provider-two", model: "b" };
const profile = (value: string, fast = false): FavoriteData =>
  favoriteData(
    [a],
    [
      {
        ...a,
        options: [
          { id: "effort", value },
          { id: "fastMode", value: fast },
        ],
      },
    ],
  );
const original = profile("high");
const observe = (data: FavoriteData, previous: FavoriteFrame | null = null, laptop = false) =>
  observeFavorites(laptop ? "laptop" : "desktop", previous, data, () => (laptop ? "L" : "D"));
const d = observe(original),
  l = observe(original, null, true);
const joint = reconcileFavorites("desktop", d, l).next!;
const merge = (left: FavoriteData, right: FavoriteData) =>
  reconcileFavorites("desktop", observe(left, joint), observe(right, joint, true));

it("requires a choice at first contact and honors either device, including a reset", () => {
  const defaults = favoriteData(null, []);
  const fresh = observe(defaults, null, true);
  const prompt = reconcileFavorites("desktop", d, fresh);
  expect(prompt.conflict).toEqual({ desktop: original, laptop: defaults });
  for (const choice of ["desktop", "laptop"] as const) {
    const confirmed = reconcileFavorites("laptop", fresh, d, choice).next!;
    expect(confirmed.value).toEqual(prompt.conflict?.[choice]);
    expect(reconcileFavorites("desktop", d, confirmed).next).toEqual(confirmed);
  }
  const changed = observe(profile("low"), joint, true);
  expect(reconcileFavorites("desktop", joint, changed).next?.value).toEqual(changed.value);
  expect(reconcileFavorites("laptop", changed, joint).next).toEqual(changed);
  const newInstall = observeFavorites("laptop", null, defaults, () => "new-laptop");
  expect(reconcileFavorites("laptop", newInstall, joint).conflict).toBeDefined();
  expect(reconcileFavorites("desktop", joint, observe(defaults, joint, true)).next?.value).toEqual(
    defaults,
  );
});

it("keeps independent edits even when there is also a conflict and detects concurrent deletion", () => {
  const low = profile("low"),
    fast = profile("high", true);
  expect(merge(low, fast).next?.value).toEqual(profile("low", true));
  const auto = (v: FavoriteData) => favoriteData(null, v.presets, [a]);
  const pairedAuto = { ...joint, common: auto(original), value: auto(original) };
  expect(
    reconcileFavorites(
      "desktop",
      observe(auto(low), pairedAuto),
      observe(auto(fast), pairedAuto, true),
    ).next?.value,
  ).toEqual(auto(profile("low", true)));
  const conflict = merge(low, profile("max", true));
  expect(conflict.conflict).toEqual({
    desktop: profile("low", true),
    laptop: profile("max", true),
  });
  expect(merge(favoriteData([], []), low).conflict).toBeDefined();
  expect(merge(favoriteData([a, b], original.presets), low).next?.value).toEqual(
    favoriteData([a, b], low.presets),
  );
  const x = observe(low, joint),
    y = observe(fast, joint, true);
  expect(reconcileFavorites("desktop", x, y)).toEqual(reconcileFavorites("laptop", y, x));
});

it("does not silently undo a second choice made offline, or a change made after the prompt opened", () => {
  const left = observe(profile("max"), joint),
    right = observe(profile("low"), joint, true);
  const useLeft = reconcileFavorites("desktop", left, right, "desktop").next!;
  const useRight = reconcileFavorites("laptop", right, left, "laptop").next!;
  const changed = observe(profile("persistent"), right, true);
  expect(reconcileFavorites("desktop", useLeft, useRight).conflict).toBeDefined();
  expect(reconcileFavorites("desktop", useLeft, changed).conflict).toBeDefined();
});

it("carries only favorite presets and leaves unrelated local provider choices untouched", () => {
  const extras = { id: "unrelated", value: "not-shared" };
  const local = [
    { ...a, options: [extras, { id: "fastMode", value: false }] },
    { ...b, options: [{ id: "effort", value: "max" }] },
  ];
  expect(favoriteData([a], local).presets).toEqual([
    { ...a, options: [{ id: "fastMode", value: false }] },
  ]);
  expect(favoriteData(null, local, [a]).presets).toEqual(favoriteData([a], local).presets);
  const next = applyFavoriteData(profile("low", true), local, original);
  expect(next[0]?.options).toContainEqual(extras);
  expect(next[1]).toEqual(local[1]);
  expect(favoriteData([a], next)).toEqual(profile("low", true));
});
