import "~/index.css";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { QhFileSearch } from "./QhFileSearch";

const areas = { sharing: "共享与访问", mobile: "官方移动端源码" };
const changes = [
  { path: "apps/web/Home.tsx", status: "modified", scope: "sharing" },
  { path: "new.ts", status: "added", scope: "sharing" },
];
const toggle = { name: /查找文件/ };
it("loads the bundled catalog on demand, paginates and filters by section and Windows-style paths", async () => {
  let loads = 0;
  const loadIndex = async () => {
    loads++;
    return Array.from(
      { length: 26 },
      (_, i) => ["mobile", "apps/mobile/File" + i + ".ts"] as const,
    );
  };
  await using ui = await render(
    <QhFileSearch areas={areas} changes={changes} expected={26} loadIndex={loadIndex} />,
  );
  expect(loads).toBe(0);
  await userEvent.click(ui.getByRole("button", toggle));
  await expect.element(ui.getByText(/匹配 28 个文件/)).toBeVisible();
  await userEvent.click(ui.getByRole("button", { name: "下一页" }));
  await expect.element(ui.getByText("apps/mobile/File25.ts")).toBeVisible();
  await expect.element(ui.getByRole("button", { name: "下一页" })).toBeDisabled();
  const input = ui.getByRole("searchbox", { name: "按功能或文件名查找" });
  await input.fill("共享 WEB\\HOME");
  await expect.element(ui.getByText("apps/web/Home.tsx")).toBeVisible();
  await expect.element(ui.getByText(/匹配 1 个文件/)).toBeVisible();
  await userEvent.click(ui.getByRole("button", { name: "仅相同" }));
  await expect.element(ui.getByText(/没有匹配项/)).toBeVisible();
  await userEvent.click(ui.getByRole("button", { name: "清空" }));
  await expect.element(ui.getByText(/匹配 26 个文件/)).toBeVisible();
  await userEvent.click(ui.getByRole("button", { name: "仅改动" }));
  await expect.element(ui.getByText(/匹配 2 个文件/)).toBeVisible();
  await userEvent.click(ui.getByRole("button", toggle));
  await userEvent.click(ui.getByRole("button", toggle));
  expect(loads).toBe(1);
});

it("does not report false zeroes for a missing or incomplete file index", async () => {
  let loads = 0;
  const loadIndex = async () => {
    loads++;
    if (loads === 1) throw Error("unavailable");
    if (loads === 2) return [];
    return [["sharing", "official.ts"]] as const;
  };
  await using ui = await render(
    <QhFileSearch areas={areas} changes={changes} expected={1} loadIndex={loadIndex} />,
  );
  await userEvent.click(ui.getByRole("button", toggle));
  await expect.element(ui.getByRole("alert")).toBeVisible();
  await userEvent.click(ui.getByRole("button", { name: "重试" }));
  await expect.element(ui.getByRole("alert")).toBeVisible();
  await userEvent.click(ui.getByRole("button", { name: "重试" }));
  await expect.element(ui.getByText("official.ts")).toBeVisible();
});
