import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { QhLatestComparison } from "./QhLatestComparison";
import type { compareOfficialTree } from "./qhOfficialTree";

it("keeps the build comparison separate and shows upstream-only paths after a retry", async () => {
  const compare = vi
    .fn<typeof compareOfficialTree>()
    .mockRejectedValueOnce(Error("truncated"))
    .mockResolvedValueOnce({
      tag: "v0.3.0",
      identical: [["sharing", "auth/clients.ts"]],
      changes: [
        { scope: "sharing", path: "auth/connection.ts", status: "modified" },
        { scope: "sharing", path: "auth/only-local.ts", status: "added" },
        { scope: "mobile", path: "apps/mobile/next.ts", status: "deleted" },
      ],
    });
  await using page = await render(
    <QhLatestComparison
      tag="v0.3.0"
      expected={3}
      areas={{ sharing: "共享与访问", mobile: "移动端" }}
      compare={compare}
    />,
  );
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  expect(compare).not.toHaveBeenCalled();
  await userEvent.click(button("与最新稳定版对照"));
  await expect.element(page.getByRole("alert")).toBeVisible();
  await userEvent.click(button("重新对照最新稳定版"));
  expect(compare).toHaveBeenCalledWith("v0.3.0", 3);
  await expect.element(page.getByText("与官方相同 25.00%")).toBeVisible();
  await expect.element(page.getByText("有差异 75.00%")).toBeVisible();
  await expect.element(page.getByText("apps/mobile/next.ts")).not.toBeInTheDocument();
  await userEvent.click(button("查找最新稳定版对照中的文件"));
  await expect.element(page.getByText("仅官方有", { exact: true })).toBeVisible();
  await expect.element(page.getByText("仅 QH 有", { exact: true })).toBeVisible();
  await expect.element(page.getByText("两边不同", { exact: true })).toBeVisible();
  await expect.element(page.getByText("apps/mobile/next.ts")).toBeVisible();
  await userEvent.click(button("仅相同"));
  await expect.element(page.getByText("auth/clients.ts")).toBeVisible();
  await userEvent.click(button("收起最新稳定版对照"));
  await userEvent.click(button("与最新稳定版对照"));
  expect(compare).toHaveBeenCalledTimes(2);
});
