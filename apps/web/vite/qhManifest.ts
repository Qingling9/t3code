// oxlint-disable effecttsgo/node-builtin-import -- Vite config runs synchronously before the app runtime.
import * as NodeChildProcess from "node:child_process";

import { scopes, scopeFor } from "../src/custom/qhScopes.ts";
import { qhUpstreamTag } from "../src/custom/qhVersion.ts";

export function qhManifest(
  root: string,
  workingTree: boolean,
  identical?: [string, string][],
  released?: [string, string][],
) {
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 16_000_000,
    }).trimEnd();
  const tracked = (path: string) => Boolean(path) && !path.startsWith(".repos/");
  const base = qhUpstreamTag;
  const upstream = "7d83e0cad934e53da313b1e4e410695d9706669d";
  try {
    const revision = git("rev-parse", "HEAD");
    // Bind the optional online comparison to this exact public build. Keep it out of the
    // startup bundle; never inspect a user's working tree or their local project paths.
    if (!workingTree && released) {
      for (const entry of git("ls-tree", "-rzt", revision).split("\0")) {
        if (!entry) continue;
        const split = entry.indexOf("\t");
        const path = entry.slice(split + 1);
        if (!tracked(path) || path === ".repos") continue;
        const [mode, type, oid] = entry.slice(0, split).split(" ");
        if (split < 0 || !mode || !type || !oid) throw new Error("Invalid Git entry");
        if (type !== "tree" || !path.includes("/")) released.push([path, mode + oid]);
      }
    }
    const paths = (ref: string) =>
      git("ls-tree", "-rz", "--name-only", ref).split("\0").filter(tracked);
    const original = new Set(paths(upstream));
    const current = new Set(
      workingTree
        ? git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
            .split("\0")
            .filter(tracked)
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
      .filter(tracked);
    if (workingTree) {
      for (const path of git("ls-files", "-z", "--deleted").split("\0")) current.delete(path);
      for (const path of current)
        if (!original.has(path) && !changes.includes(path)) changes.push(path);
    }
    const files = changes.sort().map((path) => ({
      path,
      scope: scopeFor(path),
      status: !original.has(path) ? "added" : !current.has(path) ? "deleted" : "modified",
    }));
    const unchanged = original.size - files.filter((file) => file.status !== "added").length;
    const changed = new Set(changes);
    const counts = new Map<string, number>();
    for (const path of original) {
      if (changed.has(path)) continue;
      const key = scopeFor(path);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      identical?.push([key, path]);
    }
    const sections = scopes.map(([key]) => ({ key, same: counts.get(key) ?? 0 }));
    return { base, upstream, revision, workingTree, unchanged, files, sections };
  } catch (error) {
    if (process.env.GITHUB_ACTIONS === "true") throw error;
    return null;
  }
}
