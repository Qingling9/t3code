import * as HostProcess from "@t3tools/shared/HostProcess";

type Koffi = typeof import("koffi");

interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface Foreground {
  readonly className: string;
  readonly maximizedWithCaption?: boolean;
  readonly clientRect: Rect;
  readonly screen: Rect;
}

const QUNS_ACCEPTS_NOTIFICATIONS = 5;
const shellClasses = new Set(["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"]);

function tryRead<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    // A missing native binding must not override the other check or Windows' own toast policy.
    return undefined;
  }
}

export function canShowWindowsNotificationWithApi(api: {
  readonly queryState: () => number | undefined;
  readonly readForeground: () => Foreground | undefined;
}): boolean {
  const state = tryRead(api.queryState);
  if (state !== undefined && state !== QUNS_ACCEPTS_NOTIFICATIONS) return false;

  const foreground = tryRead(api.readForeground);
  if (!foreground || foreground.maximizedWithCaption || shellClasses.has(foreground.className))
    return true;

  // Maximized window frames may extend beyond the monitor. Compare the client to the
  // whole screen, including the taskbar, in the same virtual desktop coordinates.
  const { clientRect, screen } = foreground;
  return !(
    clientRect.left <= screen.left &&
    clientRect.top <= screen.top &&
    clientRect.right >= screen.right &&
    clientRect.bottom >= screen.bottom
  );
}

function bindQueryState(koffi: Koffi) {
  const query = koffi
    .load("shell32.dll")
    .func("int __stdcall SHQueryUserNotificationState(_Out_ int *state)");
  return () => {
    const state = [0];
    return query(state) === 0 ? state[0] : undefined;
  };
}

function bindForeground(koffi: Koffi) {
  const ui = koffi.load("user32.dll");
  const rect = koffi.struct({ left: "int", top: "int", right: "int", bottom: "int" });
  const point = koffi.struct({ x: "int", y: "int" });
  const monitorInfo = koffi.struct({ size: "uint32", screen: rect, work: rect, flags: "uint32" });

  const foreground = ui.func("void * __stdcall GetForegroundWindow()");
  const getWindowLong = ui.func("int __stdcall GetWindowLongW(void *hwnd, int index)");
  const getClassName = ui.func("int __stdcall GetClassNameW(void *hwnd, void *name, int length)");
  const monitorFromWindow = ui.func("void * __stdcall MonitorFromWindow(void *hwnd, uint32 flags)");
  const getMonitorInfo = ui.func("__stdcall", "GetMonitorInfoW", "int", [
    "void *",
    koffi.inout(koffi.pointer(monitorInfo)),
  ]);
  const getClientRect = ui.func("__stdcall", "GetClientRect", "int", [
    "void *",
    koffi.out(koffi.pointer(rect)),
  ]);
  const toScreen = ui.func("__stdcall", "ClientToScreen", "int", [
    "void *",
    koffi.inout(koffi.pointer(point)),
  ]);

  return (): Foreground | undefined => {
    const hwnd = foreground();
    if (!hwnd) return undefined;
    const monitor = monitorFromWindow(hwnd, 0);
    if (!monitor) return undefined;

    const client = { left: 0, top: 0, right: 0, bottom: 0 };
    const info = { size: koffi.sizeof(monitorInfo), screen: { ...client } };
    if (!getMonitorInfo(monitor, info) || !getClientRect(hwnd, client)) return undefined;
    const start = { x: client.left, y: client.top };
    const end = { x: client.right, y: client.bottom };
    if (!toScreen(hwnd, start) || !toScreen(hwnd, end)) return undefined;

    const name = Buffer.alloc(512);
    const length = getClassName(hwnd, name, name.byteLength / 2);
    return {
      className: name.toString("utf16le", 0, length * 2),
      // A custom title bar with an auto-hidden taskbar can fill the monitor when maximized.
      // Borderless games and F11 windows drop WS_CAPTION, even if WS_MAXIMIZE remains set.
      maximizedWithCaption: (getWindowLong(hwnd, -16) & 0x01c00000) === 0x01c00000,
      screen: info.screen,
      clientRect: {
        left: Math.min(start.x, end.x),
        top: start.y,
        right: Math.max(start.x, end.x),
        bottom: end.y,
      },
    };
  };
}

let queryState: ReturnType<typeof bindQueryState> | undefined;
let readForeground: ReturnType<typeof bindForeground> | undefined;

export async function canShowWindowsNotification(): Promise<boolean> {
  if (HostProcess.Platform.defaultValue() !== "win32") return true;
  const koffi = await import("koffi").catch(() => undefined);
  if (!koffi) return true;
  return canShowWindowsNotificationWithApi({
    queryState: () => (queryState ??= bindQueryState(koffi))(),
    readForeground: () => (readForeground ??= bindForeground(koffi))(),
  });
}
