import { expect, it } from "vite-plus/test";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { readQhNote, writeQhNote, qhNoteThreadIds, promoteQhNote } from "./qhThreadNotes";
it("promotes notes once, keeps device and thread boundaries and does not overwrite existing text", () => {
  const env = EnvironmentId.make("local-note-test"),
    other = EnvironmentId.make("other-note-test"),
    id = ThreadId.make("note-thread");
  const key = scopedThreadKey(scopeThreadRef(env, id));
  const different = scopedThreadKey(scopeThreadRef(other, id));
  const draft = "draft-for-note-test";
  try {
    expect(writeQhNote(draft, "remember")).toBe(true);
    writeQhNote(key, "existing");
    writeQhNote(different, "other");
    promoteQhNote(draft, key);
    promoteQhNote(draft, key);
    expect(readQhNote(draft)).toBe("");
    expect(readQhNote(key)).toBe("existing\nremember");
    expect(qhNoteThreadIds(env)).toEqual([id]);
    writeQhNote(key, "");
    expect(qhNoteThreadIds(env)).toEqual([]);
    expect(readQhNote(different)).toBe("other");
  } finally {
    for (const k of [key, different, draft]) writeQhNote(k, "");
  }
});
