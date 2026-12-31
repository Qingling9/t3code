import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import {
  nextCheckDelay,
  observeModels,
  reconcileDiscoveries,
  type CatalogModel,
} from "./modelDiscovery";

const model = (account: string, slug: string): CatalogModel => ({
  providerInstanceId: ProviderInstanceId.make(account),
  account,
  name: slug,
  model: slug,
  key: JSON.stringify([account, slug]),
});

it("starts each account silently and remembers dismissed models across lost connections", () => {
  const original = model("work", "first");
  const added = model("work", "second");
  const initial = observeModels({ accounts: [], known: [], pending: [], checkedAt: 1 }, [original]);
  expect(initial.pending).toEqual([]);
  const updated = observeModels(initial, [added, model("home", "second")]);
  expect(updated.pending).toEqual([added.key]);
  const offline = observeModels({ ...updated, pending: [] }, []);
  const restored = observeModels(offline, [original, added, model("home", "third")]);
  expect(restored.pending).toEqual([model("home", "third").key]);
});

it("keeps independent large-task and general decisions through either save order and reconnect", () => {
  const original = model("work", "first");
  const added = model("work", "second");
  const before = observeModels({ accounts: [], known: [], pending: [], checkedAt: 1 }, [original]);
  const both = observeModels(before, [added], true);
  expect(both.pending).toEqual([added.key]);
  expect(both.largePending).toEqual([added.key]);
  const general = reconcileDiscoveries(both, { general: [added] }, true);
  const large = reconcileDiscoveries(both, { largeTask: [added] }, true);
  expect(general.pending).toEqual([]);
  expect(general.largePending).toEqual([added.key]);
  expect(large.pending).toEqual([added.key]);
  expect(large.largePending).toEqual([]);
  const reconnected = observeModels(observeModels(general, [], true), [original, added], true);
  expect(reconnected.largePending).toEqual([added.key]);
  const done = reconcileDiscoveries(reconnected, { general: [added], largeTask: [added] }, true);
  expect(done.largePending).toEqual([]);
  expect(done.pending).toEqual([]);
  expect(reconcileDiscoveries(large, { general: [added] }, true).pending).toEqual([]);
  expect(
    reconcileDiscoveries(observeModels(before, [added]), { general: [added] }, true).largePending,
  ).toEqual([added.key]);
  expect(observeModels({ ...before, pending: [] }, [original], true).largePending).toEqual([]);
});

it("catches up on reconnect without refreshing when disabled", () => {
  const checkedAt = Date.UTC(2026, 0, 1);
  const due = checkedAt + 10 * 3_600_000;
  expect(nextCheckDelay(checkedAt, 10, due - 1)).toBe(1);
  expect(nextCheckDelay(checkedAt, 10, due)).toBe(0);
  expect(nextCheckDelay(checkedAt, 10, due + 1)).toBe(0);
  expect(nextCheckDelay(checkedAt, 0, due + 1)).toBeNull();
});
