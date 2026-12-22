import {
  fileBasename,
  isAbsolutePath,
  isHostPath,
  isNetworkPath,
  isPosixAbsolutePath,
  isWindowsAbsolutePath,
  stripSlashPrefixedWindowsDrive,
} from "./path.ts";

const POSITION_SUFFIX_CAPTURE_PATTERN = /:(\d+)(?::(\d+)|-(\d+))?$/;

// The default OS verb for a script or shortcut can be "run". Only hand ordinary
// documents to that verb. Everything else can still be located or opened explicitly.
const documentExtensions = new Set(
  (
    "txt md markdown mdx rst log ini cfg conf toml json jsonc jsonl yaml yml xml tex csv tsv " +
    "html htm css pdf rtf doc docx xls xlsx ppt pptx odt ods odp epub " +
    "ico png jpg jpeg gif apng webp bmp tif tiff avif heic heif svg psd " +
    "avi mp4 m4v mov webm mkv wav mp3 m4a aac flac ogg srt vtt " +
    "c h cc cpp hpp cs java kt rs go swift ts tsx jsx vue svelte sql diff patch " +
    "zip rar 7z tar gz bz2 xz"
  ).split(" "),
);

export function canOpenDocumentByDefault(path: string): boolean {
  if (isNetworkPath(path) || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(path)) return false;
  const pathWithoutDrive = path.replace(/^[a-z]:[\\/]/i, "");
  if (pathWithoutDrive.includes(":") || /[. ]$/.test(pathWithoutDrive)) return false;
  const extension = /\.([a-z0-9]+)$/i.exec(fileBasename(path))?.[1];
  return !!extension && documentExtensions.has(extension.toLowerCase());
}

/** A copy never accepts a destination path or a Windows device name from a renderer. */
export function documentCopyName(name: string): string | null {
  if (
    !name ||
    name.length > 190 ||
    name !== name.trim() ||
    name.endsWith(".") ||
    /[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
    /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name)
  )
    return null;
  return canOpenDocumentByDefault(name) ? name : name + ".download";
}

// GitHub's selection anchors may carry columns on both ends: `#L12C5-L14C2`.
const POSITION_HASH_PATTERN = /^#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?$/i;

/**
 * Keeps paths percent-encoded to avoid double decoding. `localhost` and `localHostname` (the
 * machine the path lives on) are local authorities; any other becomes a UNC share.
 */
export function parseFileUrlHref(
  href: string,
  localHostname?: string,
): { readonly path: string; readonly hash: string } | null {
  // Chromium on Windows parses any one-letter scheme as a drive letter
  // (`new URL("d:x")` is `file:///D:/x`), so the protocol check alone would turn
  // such links into file links only on Windows.
  if (!href.trim().toLowerCase().startsWith("file:")) return null;
  try {
    const parsed = new URL(href);
    if (parsed.protocol.toLowerCase() !== "file:") return null;

    const host = parsed.hostname.toLowerCase();
    let localHost = "";
    if (host && localHostname) {
      try {
        localHost = new URL(`file://${encodeURIComponent(localHostname)}/`).hostname;
      } catch {
        // System hostnames need not be valid URL authorities; they cannot match a file URI.
      }
    }
    const uncHostname = host === "localhost" || host === localHost ? "" : parsed.hostname;
    const path = uncHostname
      ? `\\\\${uncHostname}${parsed.pathname.replaceAll("/", "\\")}`
      : parsed.pathname;
    if (path.length === 0) return null;
    return { path: stripSlashPrefixedWindowsDrive(quoteStrayPercents(path)), hash: parsed.hash };
  } catch {
    return null;
  }
}

// URL parsing keeps a literal `%` (`100%/`), which would stop the escapes beside it decoding.
// A path that still cannot decode (`%FF`) keeps its original spelling for callers' fallback.
function quoteStrayPercents(path: string): string {
  const quoted = path.replace(/%(?![0-9A-Fa-f]{2})/g, "%25");
  try {
    decodeURIComponent(quoted);
    return quoted;
  } catch {
    return path;
  }
}

export interface FilePathPosition {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
  /** The last line of a range such as `:42-64`. Editors open at `line`. */
  readonly endLine?: number;
}

export function splitFilePathPosition(path: string, hash = ""): FilePathPosition {
  const suffixMatch = path.match(POSITION_SUFFIX_CAPTURE_PATTERN);
  const match = suffixMatch ?? hash.match(POSITION_HASH_PATTERN);
  if (!match?.[1]) return { path };

  const line = Number.parseInt(match[1], 10);
  const column = match[2] === undefined ? undefined : Number.parseInt(match[2], 10);
  const endLine = match[3] === undefined ? undefined : Number.parseInt(match[3], 10);
  return {
    path: suffixMatch ? path.slice(0, -suffixMatch[0].length) : path,
    ...(line > 0 ? { line } : {}),
    ...(column !== undefined && column > 0 ? { column } : {}),
    ...(line > 0 && endLine !== undefined && endLine > line ? { endLine } : {}),
  };
}

export function formatFilePathPosition(position: FilePathPosition): string {
  if (!position.line) return position.path;
  return `${position.path}:${position.line}${position.column ? `:${position.column}` : ""}`;
}

export function joinPath(base: string, next: string, separator: "/" | "\\"): string {
  if (separator === "\\") {
    const cleanBase = base.replace(/[\\/]+$/, "");
    return `${cleanBase}\\${next.replaceAll("/", "\\")}`;
  }
  const cleanBase = base.replace(/\/+$/, "");
  return `${cleanBase}/${next.replace(/^\/+/, "")}`;
}

function inferHomeFromCwd(cwd: string): string | undefined {
  const posixUser = cwd.match(/^\/Users\/([^/]+)/);
  if (posixUser?.[1]) {
    return `/Users/${posixUser[1]}`;
  }

  const posixHome = cwd.match(/^\/home\/([^/]+)/);
  if (posixHome?.[1]) {
    return `/home/${posixHome[1]}`;
  }

  if (cwd === "/root" || cwd.startsWith("/root/")) {
    return "/root";
  }

  const windowsUser = cwd.match(/^([A-Za-z]:[\\/]Users[\\/][^\\/]+)/i);
  if (windowsUser?.[1]) {
    return windowsUser[1];
  }

  return undefined;
}

/**
 * `~/rest` under the host's `homeDirectory`, or else under the home folder `cwd` sits in, which
 * only a home one level below `/home` or `/Users` names. Undefined when neither gives a home.
 */
export function expandHomePath(
  path: string,
  cwd: string,
  homeDirectory?: string,
): string | undefined {
  const home = homeDirectory || inferHomeFromCwd(cwd);
  if (!home) return undefined;
  return joinPath(home, path.slice(2), isWindowsAbsolutePath(home) ? "\\" : "/");
}

export function resolvePathLinkTarget(
  rawPath: string,
  cwd: string,
  homeDirectory?: string,
): string {
  const position = splitFilePathPosition(rawPath);
  const { path } = position;

  let resolvedPath = path;
  if (path.startsWith("~/") || (isWindowsAbsolutePath(cwd) && path.startsWith("~\\"))) {
    resolvedPath = expandHomePath(path, cwd, homeDirectory) ?? path;
  } else if (!isAbsolutePath(path)) {
    const separator: "/" | "\\" = isWindowsAbsolutePath(cwd) ? "\\" : "/";
    resolvedPath = joinPath(cwd, path.replace(/^(?:\.\/)+/, ""), separator);
  }

  return formatFilePathPosition({ ...position, path: resolvedPath });
}

// A UNC or device share, a drive, or `/`: the part of a folder `..` cannot climb out of.
const LINK_BASE_ROOT_PATTERN =
  /^(?:[\\/]{2}(?:[?.][\\/](?:UNC[\\/])?)?[^\\/]+[\\/][^\\/]+(?:[\\/]+|$)|[A-Za-z]:[\\/]+|\/)/i;

/**
 * Resolves a Markdown link's path against the folder it is read from. Links resolve like URLs, so
 * a relative target's `.` and `..` collapse textually. Absolute and `~` targets are returned as
 * written, and terminal paths use `resolvePathLinkTarget`: there a symlinked `link/..` must reach
 * the filesystem to name the file the author meant.
 */
export function resolveMarkdownLinkPath(path: string, baseDir: string): string {
  if (isHostPath(path)) return path;
  const isWindows = isWindowsAbsolutePath(baseDir);
  const separator = isWindows ? "\\" : "/";
  const joined = joinPath(baseDir, path.replace(/^(?:\.\/)+/, ""), separator);
  const root = LINK_BASE_ROOT_PATTERN.exec(baseDir)?.[0];
  if (root === undefined) return joined;

  const separators = isWindows ? /[\\/]+/ : /\/+/;
  const targetSegments = path.split(separators);
  if (!targetSegments.some((segment) => segment === "." || segment === "..")) return joined;

  const segments = baseDir
    .slice(root.length)
    .split(separators)
    .filter((segment) => segment !== "" && segment !== ".");
  for (const segment of targetSegments) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") segments.push(segment);
    // Above the root, or past a `..` the folder itself carries, there is nothing to collapse.
    else if (segments.length === 0 || segments.at(-1) === "..") return joined;
    else segments.pop();
  }
  const trailing = segments.length > 0 && targetSegments.at(-1) === "" ? separator : "";
  const resolved = `${root.replace(/[\\/]+$/, "")}${separator}${segments.join(separator)}${trailing}`;
  // On POSIX `\` is a file name character, so `../\host\share` at `/` would read as a network path.
  return isNetworkPath(resolved) === isNetworkPath(baseDir) ? resolved : joined;
}

function fileLinkPathKey(path: string): string {
  return isPosixAbsolutePath(path) ? path : path.replaceAll("\\", "/");
}

function pathParentSegments(pathKey: string): string[] {
  const segments = pathKey.split("/").filter((segment) => segment.length > 0);
  return segments.slice(0, -1);
}

export function buildFileLinkParentSuffixByPath(
  filePaths: ReadonlyArray<string>,
): Map<string, string> {
  const groups = new Map<string, Set<string>>();
  for (const filePath of filePaths) {
    const pathKey = fileLinkPathKey(filePath);
    const pathSegments = pathKey.split("/").filter((segment) => segment.length > 0);
    // Group by the composed name the label shows, so NFC and NFD spellings get suffixes.
    const basename = pathSegments[pathSegments.length - 1]?.normalize("NFC");
    if (!basename) continue;
    const group = groups.get(basename) ?? new Set<string>();
    group.add(pathKey);
    groups.set(basename, group);
  }

  const suffixByPath = new Map<string, string>();
  for (const group of groups.values()) {
    const uniquePaths = [...group];
    if (uniquePaths.length < 2) continue;

    // Compare folders as displayed so canonically equivalent names reach a deeper suffix.
    const parentSegmentsByPath = new Map(
      uniquePaths.map((filePath) => [filePath, pathParentSegments(filePath.normalize("NFC"))]),
    );
    const suffixCounts = new Map<string, number>();
    for (const segments of parentSegmentsByPath.values()) {
      for (let depth = 1; depth <= segments.length; depth += 1) {
        const suffix = segments.slice(-depth).join("/");
        suffixCounts.set(suffix, (suffixCounts.get(suffix) ?? 0) + 1);
      }
    }

    for (const filePath of uniquePaths) {
      const segments = parentSegmentsByPath.get(filePath) ?? [];
      let resolvedDepth = segments.length;
      for (let depth = 1; depth <= segments.length; depth += 1) {
        const candidate = segments.slice(-depth).join("/");
        if (suffixCounts.get(candidate) === 1) {
          resolvedDepth = depth;
          break;
        }
      }
      if (segments.length === 0) continue;
      const suffixDepth = Math.min(segments.length, Math.max(resolvedDepth, 2));
      suffixByPath.set(filePath, segments.slice(-suffixDepth).join("/"));
    }
  }

  return suffixByPath;
}

export function fileLinkLabel(
  file: FilePathPosition,
  parentSuffixByPath: ReadonlyMap<string, string>,
): string {
  const suffix = parentSuffixByPath.get(fileLinkPathKey(file.path));
  return (
    [
      fileBasename(file.path),
      suffix,
      file.line
        ? `L${file.line}${file.endLine ? `–${file.endLine}` : file.column ? `:C${file.column}` : ""}`
        : undefined,
    ]
      .filter(Boolean)
      .join(" · ")
      // macOS stores many names in NFD; compose them for display only.
      .normalize("NFC")
  );
}

/**
 * Where a label made by `fileLinkLabel` holds the file's name and line numbers, in order. The
 * rest is the chip's own: the folder, the `L` before a line, and the column.
 */
export function fileLinkLabelParts(label: string): Array<{ start: number; end: number }> {
  const lines = / · L(\d+)(?:–(\d+)|:C\d+)?$/.exec(label);
  const head = lines ? label.slice(0, lines.index) : label;
  const folder = head.indexOf(" · ");
  const parts = [{ start: 0, end: folder === -1 ? head.length : folder }];
  let at = (lines?.index ?? 0) + " · L".length;
  for (const line of lines?.slice(1) ?? []) {
    if (!line) continue;
    parts.push({ start: at, end: at + line.length });
    at += line.length + "–".length;
  }
  return parts;
}
