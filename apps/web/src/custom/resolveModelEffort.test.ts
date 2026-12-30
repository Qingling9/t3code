import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { resolveModelEffort } from "./resolveModelEffort";

const slug = "gpt-6.3-astra";
const dispatchInstanceId = ProviderInstanceId.make("codex");
const model = (level?: string) => ({
  model: slug,
  instanceId: dispatchInstanceId,
  options: level ? [{ id: "reasoningEffort", value: level }] : [],
});
const context = {
  slug,
  dispatchInstanceId,
  selection: model(),
  runSelection: model("persistent"),
  panelSelection: model("low"),
};

it("shows what this turn selected even when its child only records the model and the panel changes", () => {
  expect(resolveModelEffort(context)).toEqual({ effort: "persistent", source: "run" });
  expect(resolveModelEffort({ ...context, selection: undefined })).toEqual({
    effort: "persistent",
    source: "run",
  });
});

it("prefers a child's explicit effort and distinguishes panel input from run evidence", () => {
  expect(resolveModelEffort({ ...context, selection: model("high") })).toEqual({
    effort: "high",
    source: "task",
  });
  expect(resolveModelEffort({ ...context, runSelection: undefined })).toEqual({
    effort: "low",
    source: "panel",
  });
  expect(resolveModelEffort({ ...context, runSelection: model(), panelSelection: null })).toEqual({
    effort: null,
    source: "none",
  });
});

it("never applies another agent's or provider's settings to a mismatched model", () => {
  for (const mismatch of [
    { slug: "gpt-6.2-sol" },
    { dispatchInstanceId: ProviderInstanceId.make("codex-second") },
    { dispatchInstanceId: undefined },
    { selection: { ...model(), instanceId: ProviderInstanceId.make("another") } },
    { selection: { ...model("high"), model: "another" } },
  ])
    expect(resolveModelEffort({ ...context, ...mismatch })).toEqual({
      effort: null,
      source: "none",
    });
});
