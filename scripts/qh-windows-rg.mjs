// pnpm must bootstrap even when filters omit the scripts package and its Effect dependencies.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";

// .pnpmfile.cjs intentionally installs both Cursor SDKs for WSL. They both advertise "rg".
// A generated link to the extensionless ELF invokes Windows Open With instead of searching.
// Change only pnpm's Cursor launch sites, retaining the Unix target for the shared WSL tree.
function fixBin(root, dir, prefix) {
  const linux = prefix + "sdk-linux-x64/bin/rg";
  const win = prefix + "sdk-win32-x64/bin/rg.exe";
  const binary = NodePath.resolve(dir, win);
  if (!NodeFS.existsSync(dir) || !NodeFS.existsSync(NodePath.resolve(dir, linux))) return;
  if (!NodeFS.realpathSync(dir).startsWith(root + NodePath.sep))
    throw new Error("Unexpected Cursor bin directory");
  for (const file of ["rg.cmd", "rg.ps1", "rg"]) {
    const path = NodePath.join(dir, file);
    if (!NodeFS.existsSync(path)) continue;
    const stat = NodeFS.lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 131072) continue;
    const original = NodeFS.readFileSync(path, "utf8");
    if (!original.replaceAll("\\", "/").includes(linux) || original.includes("sdk-win32-x64"))
      continue;
    if (
      !NodeFS.existsSync(binary) ||
      !NodeFS.realpathSync(binary).startsWith(root + NodePath.sep) ||
      NodeFS.readFileSync(binary).readUInt16LE(0) !== 0x5a4d
    ) {
      throw new Error("A Windows ripgrep executable is required alongside Cursor's Linux SDK");
    }
    let next = original;
    if (file === "rg.cmd") {
      next = original.replaceAll(linux.replaceAll("/", "\\"), win.replaceAll("/", "\\"));
    } else if (file === "rg.ps1") {
      const target = '"$basedir/' + linux + '"';
      const choice =
        '$(if ($PSVersionTable.PSVersion.Major -lt 6 -or $IsWindows) { "$basedir/' +
        win +
        '" } else { ' +
        target +
        " })";
      next = original.replaceAll("& " + target, "& " + choice);
    } else {
      const exec = 'exec "$basedir_abs"/\'' + linux + "'";
      if (original.includes('if [ -n "$msys" ]')) {
        next = original.replace(
          exec,
          'if [ -n "$msys" ]; then\n  exec "$basedir_abs"/\'' + win + '\' "$@"\nfi\n' + exec,
        );
      }
    }
    if (next === original) throw new Error("Unexpected pnpm Cursor rg shim: " + file);
    const temp = path + ".qh-new";
    NodeFS.writeFileSync(temp, next, { flag: "wx", mode: stat.mode });
    NodeFS.renameSync(temp, path);
  }
}

// oxlint-disable-next-line t3code/no-global-process-runtime -- pnpm must run this hook without workspace dependencies.
if (NodeOS.platform() === "win32") {
  const root = NodeFS.realpathSync(NodePath.resolve(import.meta.dirname, ".."));
  const modules = NodePath.join(root, "node_modules");
  fixBin(root, NodePath.join(modules, ".bin"), "../@cursor/");
  const store = NodePath.join(modules, ".pnpm");
  if (NodeFS.existsSync(store)) {
    for (const entry of NodeFS.readdirSync(store)) {
      if (entry.startsWith("@cursor+sdk@")) {
        fixBin(
          root,
          NodePath.join(store, entry, "node_modules/@cursor/sdk/node_modules/.bin"),
          "../../../",
        );
      }
    }
  }
}
