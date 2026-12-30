import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  favoriteData,
  observeFavorites,
  reconcileFavorites,
} from "@t3tools/client-runtime/qh-favorites";
import { favoriteReplica } from "./qhFavoriteReplica";
import { favoriteSession } from "./qhFavoriteSession";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { useComposerDraftStore } from "../composerDraftStore";
import { useFavoritePresets } from "./qhFavoritePresets";

const provider = ProviderInstanceId.make("codex");
const key = "qh.favoritePresets.v1";
const model = "regular";

function PreferencesProbe() {
  const presets = useFavoritePresets();
  const current = presets.get(provider, model);
  const show = (id: string) => String(current?.find((item) => item.id === id)?.value ?? "none");
  return (
    <div>
      <output>
        {show("reasoningEffort")} {show("fastMode")} {show("unrelated")}
      </output>
      <button
        type="button"
        onClick={() =>
          presets.save(provider, model, {
            managedIds: ["reasoningEffort"],
            options: [{ id: "reasoningEffort", value: "low" }],
          })
        }
      >
        Edit effort only
      </button>
      <button type="button" onClick={presets.reset}>
        Reset favorites
      </button>
    </div>
  );
}

it("captures legacy defaults only once, preserves hidden speed, and never learns from later conversations", async () => {
  using stack = new DisposableStack();
  const before = useComposerDraftStore.getState();
  const stored = window.localStorage.getItem(key);
  stack.defer(() => {
    useComposerDraftStore.setState(before, true);
    if (stored === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, stored);
  });
  window.localStorage.removeItem(key);
  const changeConversation = (effort: string, fast: boolean) => {
    useComposerDraftStore.setState({
      stickyOptionsByModelByProvider: {
        [provider]: {
          [model]: [
            { id: "reasoningEffort", value: effort },
            { id: "fastMode", value: fast },
            { id: "unrelated", value: "never copy" },
          ],
        },
      },
    });
  };
  changeConversation("high", false);
  {
    await using view = await render(<PreferencesProbe />);
    await expect.element(view.getByRole("status")).toHaveTextContent("high false none");
    await vi.waitFor(() => expect(window.localStorage.getItem(key)).not.toBeNull());
  }
  changeConversation("max", true);
  {
    await using view = await render(<PreferencesProbe />);
    await expect.element(view.getByRole("status")).toHaveTextContent("high false none");
    await userEvent.click(view.getByRole("button", { name: "Edit effort only" }));
    await expect.element(view.getByRole("status")).toHaveTextContent("low false none");
    expect(
      useComposerDraftStore.getState().stickyOptionsByModelByProvider[provider]?.[model]?.[0]
        ?.value,
    ).toBe("max");
  }
  changeConversation("persistent", true);
  {
    await using view = await render(<PreferencesProbe />);
    await expect.element(view.getByRole("status")).toHaveTextContent("low false none");
    await userEvent.click(view.getByRole("button", { name: "Reset favorites" }));
    await expect.element(view.getByRole("status")).toHaveTextContent("none none none");
  }
  {
    await using view = await render(<PreferencesProbe />);
    await expect.element(view.getByRole("status")).toHaveTextContent("none none none");
  }
});

it("compares exact revisions, refuses a stale click, and resumes with the chosen favorites after restart", async () => {
  using cleanup = new DisposableStack();
  const pair = {
    desktop: EnvironmentId.make("favorite-test-host"),
    laptop: EnvironmentId.make("favorite-test-peer"),
  };
  const ledger = "qh.favoriteSync.v1." + JSON.stringify([pair.desktop, pair.laptop, "desktop"]);
  const names = "ql.favoriteModels.v1";
  for (const storageKey of [names, key, ledger, ledger + ".backup"]) {
    const old = localStorage.getItem(storageKey);
    cleanup.defer(() => {
      if (old === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, old);
    });
    localStorage.removeItem(storageKey);
  }
  const first = { instanceId: "codex", model: "a" },
    second = { instanceId: "codex", model: "b" };
  localStorage.setItem(names, JSON.stringify([first]));
  localStorage.setItem(
    key,
    JSON.stringify([{ ...first, options: [{ id: "effort", value: "high" }] }]),
  );
  const replica = favoriteReplica(pair, "desktop");
  const other = (value: string) =>
    favoriteData(
      null,
      [
        {
          ...second,
          options: [
            { id: "effort", value },
            { id: "fastMode", value: true },
          ],
        },
      ],
      [second],
    );
  let remote = observeFavorites("laptop", null, other("high"), () => "l");
  let calls = 0;
  const sync = favoriteSession(pair, "desktop", replica, async (input) => {
    calls++;
    return {
      state: "ready",
      version: String(remote.laptop),
      ...(input.seen === String(remote.laptop) ? {} : { frame: remote }),
    };
  });
  const signal = new AbortController().signal;
  const initial = await sync(signal);
  expect(initial.status).toBe("conflict");
  remote = observeFavorites("laptop", remote, other("low"), () => "l");
  const stale = await sync(signal, { id: initial.comparison!.id, device: "laptop" });
  expect(stale.status).toBe("conflict");
  expect(JSON.parse(localStorage.getItem(names)!)).toEqual([first]);
  await sync(signal, { id: stale.comparison!.id, device: "laptop" });
  expect(localStorage.getItem(names)).toBeNull();
  expect(JSON.parse(localStorage.getItem(ledger + ".backup")!).list).toEqual([first]);
  const restarted = favoriteReplica(pair, "desktop");
  const stored = restarted.current()!;
  expect(stored.value).toEqual(other("low"));
  remote = reconcileFavorites("laptop", remote, stored).next!;
  const resumed = favoriteSession(pair, "desktop", restarted, async () => ({
    state: "ready",
    version: "final",
    frame: remote,
  }));
  expect(await resumed(signal)).toEqual({ status: "synced" });
  expect(calls).toBe(3);
  const edit = JSON.stringify([{ ...first, options: [{ id: "effort", value: "max" }] }]);
  const later = favoriteSession(pair, "desktop", restarted, async () => {
    localStorage.setItem(names, JSON.stringify([first]));
    localStorage.setItem(key, edit);
    return {
      state: "ready",
      version: "edited",
      frame: observeFavorites("laptop", remote, other("max"), () => "l"),
    };
  });
  expect((await later(signal)).status).toBe("retry");
  expect(localStorage.getItem(key)).toBe(edit);
});
