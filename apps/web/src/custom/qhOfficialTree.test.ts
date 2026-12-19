import { describe, expect, it, vi } from "vite-plus/test";
import { compareOfficialTree } from "./qhOfficialTree";

const hash = (digit: string) => digit.repeat(40);
const item = (path: string, digit: string, mode = "100644") => ({
  path,
  mode,
  type: mode === "040000" ? "tree" : "blob",
  sha: hash(digit),
});
const local = [
  ["apps", "040000" + hash("1")],
  ["apps/a.ts", "100644" + hash("2")],
  ["apps/own.ts", "100644" + hash("3")],
  ["apps/permissions.sh", "100755" + hash("4")],
  ["docs", "040000" + hash("5")],
  ["docs/a.md", "100644" + hash("6")],
  ["package.json", "100644" + hash("7")],
] as const;
const root = {
  sha: hash("e"),
  truncated: false,
  tree: [
    item(".repos", "9", "040000"),
    item("apps", "8", "040000"),
    item("docs", "5", "040000"),
    item("package.json", "0"),
  ],
};
const apps = {
  sha: hash("8"),
  truncated: false,
  tree: [item("a.ts", "2"), item("upstream.ts", "b"), item("permissions.sh", "4")],
};
const url = "https://api.github.com/repos/pingdotgg/t3code/git/trees/";

describe("QH and upstream trees", () => {
  it("compares the exact release, skips identical folders and marks file mode changes", async () => {
    const read = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(root))
      .mockResolvedValueOnce(Response.json(apps));
    const report = await compareOfficialTree("v0.2.0", 5, local, read);
    expect(read.mock.calls.map(([input]) => input)).toEqual([
      url + "v0.2.0",
      url + hash("8") + "?recursive=1",
    ]);
    for (const [, options] of read.mock.calls) {
      expect(options).toMatchObject({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
      });
    }
    expect(report.identical.map(([, path]) => path)).toEqual(["apps/a.ts", "docs/a.md"]);
    expect(report.changes.map(({ path, status }) => [path, status])).toEqual([
      ["apps/own.ts", "added"],
      ["apps/permissions.sh", "modified"],
      ["apps/upstream.ts", "deleted"],
      ["package.json", "modified"],
    ]);
  });

  it("rejects an invalid tag or missing local index before any request", async () => {
    const read = vi.fn<typeof fetch>();
    for (const tag of ["../main", "v0.1.2-rc.1", "https://example.org", "v2.1.0?recursive=1"])
      await expect(compareOfficialTree(tag, 5, local, read)).rejects.toThrow();
    await expect(compareOfficialTree("v0.2.0", 4, local, read)).rejects.toThrow();
    await expect(compareOfficialTree("v0.2.0", 5, [], read)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { ...apps, truncated: true },
    { ...apps, truncated: undefined },
    { ...apps, sha: hash("f") },
    { ...apps, tree: [] },
    { ...apps, tree: [item("a.ts", "z")] },
    { ...apps, tree: [item("a.ts", "1"), item("a.ts", "2")] },
    { ...apps, tree: [item("a.ts", "1", "bad")] },
  ])("rejects incomplete or mismatched directories ($sha)", async (value) => {
    const read = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(root))
      .mockResolvedValueOnce(Response.json(value));
    await expect(compareOfficialTree("v0.2.0", 5, local, read)).rejects.toThrow();
  });

  it("reports no counts if rate limited or if a directory is missing from a partial root", async () => {
    for (const result of [
      new Response("", { status: 403 }),
      Response.json({ ...root, truncated: true }),
      Response.json({ ...root, tree: [item("package.json", "7")] }),
    ]) {
      const read = vi.fn<typeof fetch>().mockResolvedValueOnce(result);
      await expect(compareOfficialTree("v0.2.0", 5, local, read)).rejects.toThrow();
      expect(read).toHaveBeenCalledOnce();
    }
  });
});
