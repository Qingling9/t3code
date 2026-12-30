import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";

export function windowsQhKeys(): boolean {
  return typeof window !== "undefined" && window.desktopBridge?.getClientPlatform?.() === "win32";
}

/** Keep the terminal, web and phone bindings independent of the Windows chat editor. */
export function qhComposerEnter(
  event: Pick<KeybindingShortcut, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"> & {
    modKey?: boolean;
  },
) {
  if (event.key.toLowerCase() !== "enter" || event.altKey || event.metaKey || !windowsQhKeys())
    return null;
  const ctrl = event.ctrlKey || event.modKey === true;
  if (ctrl === event.shiftKey) return null;
  return ctrl ? "newline" : "send";
}

export function shiftEnterMode(running: boolean) {
  return running ? "queue" : "auto";
}
