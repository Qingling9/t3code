import { describe, expect, it } from "vite-plus/test";

import { resolveComposerControlsOwnership } from "./composerControlsOwnership";

const base = {
  permissionsShownInStrip: false,
  collapsed: false,
  measuredHiddenBlockCount: 0,
};

describe("resolveComposerControlsOwnership", () => {
  it("keeps permissions accessible at the default mode and gives the shortcut one owner", () => {
    const result = resolveComposerControlsOwnership(base);
    expect(result).toMatchObject({
      accessDisplay: "label",
      showModeBlock: true,
      pickerOwnsModeShortcut: false,
    });
    expect(
      resolveComposerControlsOwnership({ ...base, measuredHiddenBlockCount: 1 }),
    ).toMatchObject({
      overflowShowsPermissions: true,
      pickerOwnsModeShortcut: false,
    });
    expect(
      resolveComposerControlsOwnership({ ...base, permissionsShownInStrip: true }),
    ).toMatchObject({
      showModeBlock: false,
      pickerOwnsModeShortcut: true,
    });
  });
});
