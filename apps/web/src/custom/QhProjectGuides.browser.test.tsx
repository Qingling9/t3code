import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { render, stubGlobal } from "../../test/render";
import { useQhProjectGuides } from "./QhProjectGuides";
import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { page } from "vite-plus/test/browser";
import { environmentSession } from "../state/session";
import { getProjectFileQueryAtom } from "../components/files/projectFilesQueryState";

const shared = String.raw`D:\Reports`;
const desktop = {
  environmentId: EnvironmentId.make("desktop"),
  workspaceRoot: shared,
  environmentLabel: "Desktop",
};
const laptop = {
  environmentId: EnvironmentId.make("laptop"),
  workspaceRoot: shared,
  environmentLabel: "Laptop",
};

it("uses the configured folder only for a missing guide, keeping the host and file name fixed", async () => {
  const documents = "D:/Docs";
  const session = AsyncResult.success({ authenticated: true, scopes: [AuthFilesystemReadScope] });
  const file = {
    contents: "Project note",
    truncated: false,
    relativePath: "项目.md",
    byteLength: 12,
  };
  const seeds = [
    [environmentSession.sessionStateAtom(desktop.environmentId), session],
    [
      getProjectFileQueryAtom(desktop.environmentId, shared, "项目.md", true),
      AsyncResult.success({ ...file, exists: false, contents: "" }),
    ],
    [
      getProjectFileQueryAtom(desktop.environmentId, documents, "项目.md", true),
      AsyncResult.success(file),
    ],
  ] as const;
  const registry = AtomRegistry.make({ initialValues: seeds });
  using stack = new DisposableStack();
  stack.defer(() => registry.dispose());
  for (const [atom] of seeds) stack.defer(registry.mount<unknown>(atom));
  using _bridge = stubGlobal("desktopBridge", {
    getQhProjectGuideRoot: async ({
      environmentId,
      workspaceRoot,
    }: {
      environmentId: string;
      workspaceRoot: string;
    }) => (environmentId === "desktop" && workspaceRoot === shared ? documents : null),
  });
  await using ui = await render(
    <RegistryContext value={registry}>
      <Harness />
    </RegistryContext>,
  );
  await ui.getByRole("button", { name: "Guides" }).click();
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: /Desktop/ }).click();
  await expect.element(page.getByText("Project note")).toBeVisible();
  expect(page.getByRole("dialog").element().textContent).toContain("Docs");
});

function Harness() {
  const { dialog, openProjectGuides } = useQhProjectGuides();
  return (
    <>
      <button onClick={() => openProjectGuides([desktop, laptop, desktop])}>Guides</button>
      {dialog}
    </>
  );
}

it("reads only the chosen host for matching paths and never renders embedded project HTML", async () => {
  const session = AsyncResult.success({ authenticated: true, scopes: [AuthFilesystemReadScope] });
  const data = {
    contents: "<img src='remote'>",
    truncated: false,
    relativePath: "项目.md",
    byteLength: 18,
  };
  const seeds = [
    [environmentSession.sessionStateAtom(desktop.environmentId), session],
    [environmentSession.sessionStateAtom(laptop.environmentId), session],
    [
      getProjectFileQueryAtom(laptop.environmentId, shared, "项目.md", true),
      AsyncResult.success(data),
    ],
    [
      getProjectFileQueryAtom(desktop.environmentId, shared, "项目.md", true),
      AsyncResult.success({ ...data, exists: false, contents: "" }),
    ],
  ] as const;
  const registry = AtomRegistry.make({ initialValues: seeds });
  using stack = new DisposableStack();
  stack.defer(() => registry.dispose());
  for (const [atom] of seeds) stack.defer(registry.mount<unknown>(atom));
  await using ui = await render(
    <RegistryContext value={registry}>
      <Harness />
    </RegistryContext>,
  );
  await ui.getByRole("button", { name: "Guides" }).click();
  const picker = page.getByRole("combobox");
  await picker.click();
  expect(page.getByRole("dialog").element().querySelector("pre")).toBeNull();
  await page.getByRole("option", { name: /Laptop/ }).click();
  await expect.element(page.getByText("<img src='remote'>")).toBeVisible();
  expect(page.getByRole("dialog").element().querySelector("img")).toBeNull();
  await picker.click();
  await page.getByRole("option", { name: /Desktop/ }).click();
  expect(page.getByRole("dialog").element().textContent).toContain("does not exist");
  await expect.element(page.getByText(shared + "\\项目.md")).toBeVisible();
  expect(page.getByRole("dialog").element().querySelector("pre")).toBeNull();
});
