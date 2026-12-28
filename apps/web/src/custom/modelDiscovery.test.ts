import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { nextCheckDelay, observeModels, type CatalogModel } from "./modelDiscovery";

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

it("catches up on reconnect without refreshing when disabled", () => {
  const checkedAt = Date.UTC(2026, 0, 1);
  const due = checkedAt + 10 * 3_600_000;
  expect(nextCheckDelay(checkedAt, 10, due - 1)).toBe(1);
  expect(nextCheckDelay(checkedAt, 10, due)).toBe(0);
  expect(nextCheckDelay(checkedAt, 10, due + 1)).toBe(0);
  expect(nextCheckDelay(checkedAt, 0, due + 1)).toBeNull();
});
