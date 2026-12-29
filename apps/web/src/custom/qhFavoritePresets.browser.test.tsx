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
