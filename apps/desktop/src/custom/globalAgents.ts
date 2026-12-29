// oxlint-disable effecttsgo/node-builtin-import -- Detached native editor launch and Windows link checks use the Node APIs.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export function localDirectory(path: string) {
  return (
    /^[a-z]:[\\/]/i.test(path) &&
    !/[<>:"|?*]/.test(path.slice(2)) &&
    !path.includes("\u0000") &&
    !path.split(/[\\/]/).some((part) => part.endsWith(".") || part.endsWith(" "))
  );
}

export async function openGlobalAgents(
  home: string,
  environment: NodeJS.ProcessEnv,
): Promise<"opened" | "missing" | "failed"> {
  const codexHome = environment.CODEX_HOME || NodePath.win32.join(home, ".codex");
  const windows = environment.SystemRoot || environment.WINDIR;
  if (!windows || !localDirectory(windows) || !localDirectory(codexHome)) return "failed";
  const file = NodePath.win32.join(codexHome, "AGENTS.md");
  const editor = NodePath.win32.join(windows, "System32", "notepad.exe");
  try {
    // Reject links at each step, before following a junction into a different location.
    let parent = NodePath.win32.parse(file).root;
    for (const part of NodePath.win32
      .dirname(file)
      .slice(parent.length)
      .split("\\")
      .filter(Boolean)) {
      parent = NodePath.win32.join(parent, part);
      if (!(await NodeFSP.lstat(parent)).isDirectory()) return "failed";
    }
    if (!(await NodeFSP.lstat(file)).isFile()) return "failed";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "failed";
  }
  return new Promise((resolve) => {
    try {
      const child = NodeChildProcess.spawn(editor, [file], {
        cwd: NodePath.win32.dirname(editor),
        shell: false,
        stdio: "ignore",
        windowsHide: false,
      });
      child.once("error", () => resolve("failed"));
      child.once("spawn", () => {
        child.unref();
        resolve("opened");
      });
    } catch {
      resolve("failed");
    }
  });
}
