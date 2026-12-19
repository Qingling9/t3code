// oxlint-disable effecttsgo/node-builtin-import -- Patches Node's ChildProcess prototype before any Windows child spawn runs.
import * as NodeChildProcess from "node:child_process";

// oxlint-disable-next-line t3code/no-global-process-runtime -- Bootstrap runs before the Effect runtime exists.
if (process.platform === "win32") {
  const proto = NodeChildProcess.ChildProcess.prototype as unknown as {
    spawn: (options: Record<string, unknown>) => unknown;
    __qlWindowsHidePatched?: boolean;
  };
  if (!proto.__qlWindowsHidePatched) {
    const originalSpawn = proto.spawn;
    proto.spawn = function patchedWindowsHideSpawn(options: Record<string, unknown>) {
      if (options && typeof options === "object" && options.windowsHide === undefined) {
        options.windowsHide = true;
      }
      return originalSpawn.call(this, options);
    };
    proto.__qlWindowsHidePatched = true;
  }
}
