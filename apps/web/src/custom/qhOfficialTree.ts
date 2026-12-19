import { scopeFor } from "./qhScopes.ts";

type Entry = readonly [path: string, signature: string];
declare const __QH_RELEASE_INDEX__: readonly Entry[];
type GitTree = { readonly sha: string; readonly entries: ReadonlyMap<string, string> };
const oid = /^[a-f0-9]{40}$/;
const folder = "040000";
const stable = /^v\d+\.\d+\.\d+$/;
const failure = () => new Error("Incomplete upstream Git tree");

function readTree(value: unknown, recursive: boolean): GitTree {
  if (
    !value ||
    typeof value !== "object" ||
    !("truncated" in value) ||
    value.truncated !== false ||
    !("tree" in value) ||
    !Array.isArray(value.tree) ||
    !value.tree.length ||
    !("sha" in value) ||
    typeof value.sha !== "string" ||
    !oid.test(value.sha)
  )
    throw failure();
  const entries = new Map<string, string>();
  for (const item of value.tree) {
    if (
      !item ||
      typeof item !== "object" ||
      !("path" in item) ||
      typeof item.path !== "string" ||
      !item.path ||
      item.path.includes("\0") ||
      item.path.startsWith("/") ||
      (!recursive && item.path.includes("/")) ||
      !("sha" in item) ||
      typeof item.sha !== "string" ||
      !oid.test(item.sha) ||
      !("type" in item) ||
      !("mode" in item) ||
      typeof item.mode !== "string" ||
      !(
        (item.type === "tree" && item.mode === folder) ||
        (item.type === "blob" && /^(?:100644|100755|120000)$/.test(item.mode)) ||
        (item.type === "commit" && item.mode === "160000")
      ) ||
      entries.has(item.path)
    )
      throw failure();
    entries.set(item.path, item.mode + item.sha);
  }
  return { sha: value.sha, entries };
}

// Compare paths and Git modes as well as contents. Never request a blob, send a filename,
// follow a user-supplied URL, or treat an incomplete response as a list of deletions.
export async function compareOfficialTree(
  tag: string,
  expected: number,
  released: readonly Entry[] = typeof __QH_RELEASE_INDEX__ === "undefined"
    ? []
    : __QH_RELEASE_INDEX__,
  read: typeof fetch = fetch,
) {
  if (!stable.test(tag) || !expected || released.length < expected) throw failure();
  const local = new Map(released);
  const files = new Map(released.filter(([, id]) => !id.startsWith(folder)));
  if (files.size !== expected || local.size !== released.length) throw failure();
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]);
  const request = async (ref: string, recursive: boolean) => {
    const response = await read(
      "https://api.github.com/repos/pingdotgg/t3code/git/trees/" +
        ref +
        (recursive ? "?recursive=1" : ""),
      {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        redirect: "error",
        signal,
      },
    );
    if (!response.ok) throw failure();
    const tree = readTree(await response.json(), recursive);
    if (recursive && tree.sha !== ref) throw failure();
    return tree;
  };
  try {
    const root = await request(tag, false);
    if (!root.entries.has("package.json") || !root.entries.get("apps")?.startsWith(folder))
      throw failure();
    const upstream = new Map<string, string>();
    const matched = new Set<string>();
    const changed: Entry[] = [];
    for (const [path, id] of root.entries) {
      if (path === ".repos") continue;
      if (!id.startsWith(folder)) upstream.set(path, id);
      else if (id === local.get(path)) matched.add(path);
      else changed.push([path, id.slice(folder.length)]);
    }
    // The external .repos directory dominates the repository. Query only different
    // product directories, with bounded concurrency and no partial results.
    if (changed.length > 32) throw failure();
    const collect = async () => {
      for (let dir = changed.pop(); dir; dir = changed.pop()) {
        const [path, hash] = dir;
        const tree = await request(hash, true);
        for (const [child, id] of tree.entries) {
          if (!id.startsWith(folder)) upstream.set(path + "/" + child, id);
        }
      }
    };
    await Promise.all([collect(), collect(), collect()]);
    const identical: Entry[] = [];
    const changes: { scope: string; path: string; status: "modified" | "added" | "deleted" }[] = [];
    for (const path of [...new Set([...files.keys(), ...upstream.keys()])].sort()) {
      const current = files.get(path);
      const separator = path.indexOf("/");
      const original =
        separator > 0 && matched.has(path.slice(0, separator)) ? current : upstream.get(path);
      const scope = scopeFor(path);
      if (current === original) identical.push([scope, path]);
      else
        changes.push({
          scope,
          path,
          status: !original ? "added" : !current ? "deleted" : "modified",
        });
    }
    return { tag, identical, changes };
  } finally {
    controller.abort();
  }
}
