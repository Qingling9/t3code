import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { describe, expect, it } from "vite-plus/test";

import type { ServerProvider } from "@t3tools/contracts/server";
import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  quickThreadModelSelection,
} from "./modelTraits.ts";

describe("buildTraitsTriggerDisplay", () => {
  it.each([
    { currentValue: undefined, defaultValue: undefined, value: null, label: "Thinking" },
    { currentValue: undefined, defaultValue: "high", value: "high", label: "High" },
    { currentValue: "low", defaultValue: undefined, value: "low", label: "Low" },
    { currentValue: "max", defaultValue: "high", value: "max", label: "Max" },
    { id: "effort", currentValue: undefined, defaultValue: undefined, value: null, label: "" },
  ])("labels Pi thinking without inventing a selection: $label ($value)", (input) => {
    const descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
      id: input.id ?? "thinking",
      label: "Thinking",
      type: "select",
      options: ["low", "high", "max"].map((id) => ({
        id,
        label: id[0]!.toUpperCase() + id.slice(1),
        ...(id === input.defaultValue ? { isDefault: true } : {}),
      })),
      ...(input.currentValue ? { currentValue: input.currentValue } : {}),
    };

    expect(
      buildTraitsTriggerDisplay({
        descriptors: [descriptor],
        primarySelectDescriptorId: descriptor.id,
        ultrathinkPromptControlled: false,
      }).label,
    ).toBe(input.label);
    expect(getDescriptorStringValue(descriptor)).toBe(input.value);
  });

  it("keeps the Fast indicator when a custom preset's tier labels are translated", () => {
    const display = buildTraitsTriggerDisplay({
      descriptors: [
        {
          id: "serviceTier",
          label: "Velocidad",
          type: "select",
          options: [
            { id: "default", label: "Estándar", isDefault: true },
            { id: "fast", label: "Rápido" },
          ],
          currentValue: "fast",
        },
      ],
      primarySelectDescriptorId: null,
      ultrathinkPromptControlled: false,
    });

    expect(display).toMatchObject({ label: "Rápido", speedIcon: "fast" });
  });
});

describe("quickThreadModelSelection", () => {
  it("compares versions numerically and chooses advertised effort and Fast without selecting Ultrafast", () => {
    const provider = {
      instanceId: "codex",
      driver: "codex",
      auth: { status: "authenticated" },
      models: [
        { slug: "gpt-6.9-sol" },
        { slug: "gpt-7.1-preview" },
        { slug: "gpt-9", isCustom: true },
        { slug: "gpt-8", isLegacy: true },
        { slug: "gpt-7", subProvider: "offline" },
        {
          slug: "gpt-6.10-astra",
          capabilities: {
            optionDescriptors: [
              {
                id: "reasoningEffort",
                type: "select",
                options: ["auto", "high", "low", "medium"].map((id) => ({ id })),
              },
              {
                id: "serviceTier",
                type: "select",
                options: ["default", "ultrafast", "priority"].map((id) => ({ id })),
              },
            ],
          },
        },
      ],
      subProviders: [{ name: "offline", unavailableReason: "Not signed in" }],
    } as unknown as ServerProvider;
    expect(quickThreadModelSelection([provider], 0)).toEqual({
      instanceId: "codex",
      model: "gpt-6.10-astra",
      options: [
        { id: "reasoningEffort", value: "low" },
        { id: "serviceTier", value: "priority" },
      ],
    });
    expect(
      quickThreadModelSelection(
        [{ ...provider, auth: { status: "authenticated", subscriptionSharing: true } }],
        0,
      )?.options,
    ).toEqual([{ id: "reasoningEffort", value: "low" }]);
  });
});
