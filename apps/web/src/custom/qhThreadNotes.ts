import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
// Deliberately not in the composer, server projection, search, or provider context.
const prefix = "qh:local-note:v1:";
const unsaved = new Map<string, string>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribeQhNotes(listener: () => void) {
  listeners.add(listener);
  const receive = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(prefix)) listener();
  };
  window.addEventListener("storage", receive);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", receive);
  };
}

export function readQhNote(key: string) {
  const value = unsaved.get(key);
  if (value !== undefined) return value;
  try {
    return window.localStorage.getItem(prefix + key) ?? "";
  } catch {
    return "";
  }
}

export function qhNotePending(key: string) {
  return unsaved.has(key);
}

export function writeQhNote(key: string, value: string) {
  if (!key) return false;
  try {
    if (value) window.localStorage.setItem(prefix + key, value);
    else window.localStorage.removeItem(prefix + key);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  notify();
  return !unsaved.has(key);
}

// Only move a note after the server acknowledged the draft, never on a failed send.
export function promoteQhNote(from: string, to: string) {
  if (!from || !to || from === to) return;
  const draft = readQhNote(from);
  if (!draft) return;
  const existing = readQhNote(to);
  const value = !existing || existing === draft ? draft : existing + "\n" + draft;
  if (writeQhNote(to, value)) writeQhNote(from, "");
}

// Read keys only, never the contents of any note or unrelated storage entry.
export function qhNoteThreadIds(env: EnvironmentId) {
  const ids = new Set<ThreadId>();
  try {
    const store = window.localStorage;
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(prefix)) continue;
      const ref = parseScopedThreadKey(key.slice(prefix.length));
      if (ref?.environmentId === env) ids.add(ref.threadId);
    }
  } catch {
    /* locked storage is not evidence that a conversation disappeared */
  }
  return [...ids];
}
