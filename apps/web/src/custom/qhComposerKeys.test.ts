import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { keybindingConflictLabels } from "../components/settings/KeybindingsSettings.logic";
import { resolveShortcutCommand } from "../keybindings";
import { qhComposerEnter } from "./qhComposerKeys";

afterEach(() => {
  vi.unstubAllGlobals();
});
const enter = { key: "Enter", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false };
const win = () => vi.stubGlobal("window", { desktopBridge: { getClientPlatform: () => "win32" } });
const command = (key: string, context: Record<string, boolean>) =>
  resolveShortcutCommand({ ...enter, key }, DEFAULT_RESOLVED_KEYBINDINGS, {
    context,
    platform: "Win32",
  });
it("keeps an empty editor with queued work free of global Ctrl+Enter actions", () => {
  win();
  for (const turnRunning of [true, false])
    for (const draftThreadRoute of [true, false])
      for (const composerEmpty of [true, false]) {
        expect(
          command("Enter", {
            turnRunning,
            draftThreadRoute,
            composerEmpty,
            composerFocus: true,
            editableFocus: true,
          }),
        ).toBeNull();
      }
  expect(command("Enter", { composerFocus: false, editableFocus: false })).toBe(
    "thread.steerQueuedMessage",
  );
});
it("keeps Ctrl+N for quick chat and the terminal's own action when it has focus", () => {
  win();
  expect(command("n", { composerFocus: true })).toBe("chat.new");
  expect(command("n", { terminalFocus: true })).toBe("terminal.new");
});
it("warns about Windows composer shortcuts without claiming the terminal", () => {
  win();
  const conflicts = (key: string, when = "") =>
    keybindingConflictLabels([], { rowId: "other", key, when }, "Win32");
  expect(conflicts("ctrl+enter", "composerFocus && composerEmpty")).toContain(
    "Chat: Insert line break",
  );
  expect(conflicts("mod+enter", "turnRunning")).toContain("Chat: Insert line break");
  expect(conflicts("shift+enter")).toContain("Chat: Queue or send");
  expect(conflicts("ctrl+n", "!terminalFocus")).toContain("Chat: New temporary chat");
  expect(conflicts("ctrl+n", "terminalFocus")).toEqual([]);
  expect(conflicts("mod+enter", "!composerFocus")).toEqual([]);
  expect(conflicts("ctrl+shift+enter")).toEqual([]);
});
it("does not claim composition outside Windows or other modifier chords", () => {
  expect(qhComposerEnter(enter)).toBeNull();
  win();
  expect(qhComposerEnter({ ...enter, altKey: true })).toBeNull();
  expect(qhComposerEnter({ ...enter, metaKey: true })).toBeNull();
  expect(qhComposerEnter({ ...enter, shiftKey: true })).toBeNull();
  expect(qhComposerEnter({ ...enter, key: "n" })).toBeNull();
});
