// oxlint-disable effecttsgo/node-builtin-import -- Vite config runs synchronously before the app runtime.
import * as NodeChildProcess from "node:child_process";

export function qhManifest(root: string, workingTree: boolean) {
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 16_000_000,
    }).trimEnd();
  const base = "v0.1.17";
  const upstream = "7d83e0cad934e53da313b1e4e410695d9706669d";
  try {
    const revision = git("rev-parse", "HEAD");
    const paths = (ref: string) =>
      git("ls-tree", "-rz", "--name-only", ref).split("\0").filter(Boolean);
    const original = new Set(paths(upstream));
    const current = new Set(
      workingTree
        ? git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
            .split("\0")
            .filter(Boolean)
        : paths(revision),
    );
    const changes = git(
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      upstream,
      ...(workingTree ? [] : [revision]),
    )
      .split("\0")
      .filter(Boolean);
    if (workingTree)
      for (const path of current)
        if (!original.has(path) && !changes.includes(path)) changes.push(path);
    const files = changes.sort().map((path) => ({
      path,
      status: !original.has(path) ? "added" : !current.has(path) ? "deleted" : "modified",
    }));
    const unchanged = original.size - files.filter((file) => file.status !== "added").length;
    return { base, upstream, revision, workingTree, unchanged, files };
  } catch (error) {
    if (process.env.GITHUB_ACTIONS === "true") throw error;
    return null;
  }
}
