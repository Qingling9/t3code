import type { ServerProvider } from "@t3tools/contracts/server";
import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { ModelDispatchNotice } from "./ModelDispatchNotice";

const instanceId = ProviderInstanceId.make("codex");
const model = "gpt-6.3-astra";
const selection = (value: string) => ({
  instanceId,
  model,
  options: [{ id: "reasoningEffort", value }],
});
const task = {
  id: "sample",
  title: "Task",
  providerInstanceId: instanceId,
  model,
  modelSelection: { instanceId, model, options: [] },
  remoteChild: {
    environmentId: EnvironmentId.make("other"),
    threadId: ThreadId.make("task"),
    label: "Linked",
  },
};

it("shows the main turn choice separately for a linked task without its own effort", async () => {
  await using _screen = await render(
    <SharedTooltipProvider>
      <ModelDispatchNotice
        tasks={[task]}
        providers={[]}
        runSelection={selection("persistent")}
        panelSelection={selection("low")}
      />
    </SharedTooltipProvider>,
  );
  await expect
    .element(page.getByText("Parent turn selected Persistent", { exact: false }))
    .toBeVisible();
  expect(document.body.innerText).toContain(model);
  expect(document.body.innerText).not.toMatch(/Effort not reported|Low/);
});

it("never borrows effort from a mismatched remote child and prefers explicit effort", async () => {
  await using _screen = await render(
    <SharedTooltipProvider>
      <ModelDispatchNotice
        tasks={[{ ...task, modelSelection: selection("high") }]}
        providers={[]}
        runSelection={selection("persistent")}
      />
      <ModelDispatchNotice
        tasks={[{ ...task, executedModel: "other" }]}
        providers={[]}
        runSelection={selection("persistent")}
      />
      <ModelDispatchNotice tasks={[task]} providers={[]} panelSelection={selection("low")} />
    </SharedTooltipProvider>,
  );
  await expect.element(page.getByText("Panel selection: Low", { exact: false })).toBeVisible();
  expect(document.body.innerText).toContain("· High");
  expect(document.body.innerText.match(/Effort not reported/g)).toHaveLength(1);
  expect(document.body.innerText).not.toContain("Persistent");
});

it("renders the selected effort and model label on a Chinese linked chat", async () => {
  const provider: ServerProvider = {
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-22T00:00:00Z",
    skills: [],
    slashCommands: [],
    instanceId,
    models: [{ slug: model, name: "GPT-6.3 Astra", isCustom: false, capabilities: null }],
  };
  await using _screen = await render(
    <SharedTooltipProvider>
      <ModelDispatchNotice
        tasks={[task]}
        providers={[provider]}
        runSelection={selection("persistent")}
        panelSelection={selection("low")}
      />
    </SharedTooltipProvider>,
    { locale: "zh" },
  );
  await expect.element(page.getByText("主对话本轮已选 Persistent", { exact: false })).toBeVisible();
  expect(document.body.innerText).toContain("GPT-6.3 Astra");
  expect(document.body.innerText).not.toMatch(/强度未报告|Low|自动选模/);
});
