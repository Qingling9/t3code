import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { QhConversationImport } from "@t3tools/contracts/ipc";

// Only the packaged desktop can supply a local receipt. One batch represents a completed
// copy of all projects from its source environments, never a live alias between servers.
const APPLIED = "qh:conversation-import:applied:v1";
const DRAFTS = "t3code:composer-drafts:v1";
const PROJECT = "t3code:last-used-project:v1";
const SIDEBAR = "t3code:ui-state:v1";
const CLOSED = "t3code:closed-views:v2";
const PANELS = "t3code:right-panel-state:v2";

type Stored = Record<string, unknown>;
const record = (value: unknown): value is Stored =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function prepareImportedViews(
  receipt: QhConversationImport,
  storage: Pick<Storage, "getItem" | "setItem">,
) {
  if (storage.getItem(APPLIED) === receipt.batch) return;
  const routes = new Map<string, EnvironmentId>(
    receipt.routes.map((route) => [route.source, route.destination]),
  );
  const move = (key: string) => {
    const separator = key.indexOf(":");
    const destination = routes.get(separator === -1 ? key : key.slice(0, separator));
    return destination ? destination + (separator === -1 ? "" : key.slice(separator)) : key;
  };
  const moveField = (value: unknown, field: string) => {
    if (record(value) && typeof value[field] === "string") value[field] = move(value[field]);
  };
  const moveKeys = (owner: Stored, key: string) => {
    const values = owner[key];
    if (!record(values)) return;
    const next = Object.entries(values).map(([name, value]) => [move(name), value] as const);
    if (new Set(next.map(([name]) => name)).size !== next.length) {
      throw new Error("Both environments have saved state for this view");
    }
    owner[key] = Object.fromEntries(next);
  };

  // Only structural references move. Do not search-and-replace draft text, paths, URLs,
  // provider identifiers or queued actions: none of them are navigation targets.
  const edits = new Map<string, { before: string; after: string }>();
  for (const key of [DRAFTS, PROJECT, SIDEBAR, CLOSED, PANELS]) {
    const raw = storage.getItem(key);
    if (!raw || !receipt.routes.some(({ source }) => raw.includes(source))) continue;
    let value: unknown = JSON.parse(raw);
    const original = JSON.stringify(value);
    if (key === PROJECT && typeof value === "string") {
      value = move(value);
    } else if (record(value)) {
      const state = record(value.state) ? value.state : value;
      if (key === DRAFTS) {
        if (record(state.draftThreadsByThreadKey)) {
          for (const draft of Object.values(state.draftThreadsByThreadKey)) {
            if (!record(draft)) continue;
            // An old automatic placement would override the requested same-machine destination.
            if (typeof draft.environmentId === "string" && routes.has(draft.environmentId)) {
              draft.environmentSelection = "manual";
              draft.loadBalancedEnvironmentId = null;
            }
            moveField(draft, "environmentId");
            moveField(draft, "loadBalancedEnvironmentId");
            moveField(draft, "logicalProjectKey");
            moveField(draft.promotedTo, "environmentId");
          }
        }
        moveKeys(state, "draftsByThreadKey");
        moveKeys(state, "draftThreadsByThreadKey");
        moveKeys(state, "logicalProjectDraftThreadKeyByLogicalProjectKey");
      } else if (key === SIDEBAR) {
        moveKeys(state, "projectExpandedById");
        moveKeys(state, "threadLastVisitedAtById");
        for (const list of ["projectOrder", "sidebarProjectScopeKeys"]) {
          const values = state[list];
          if (Array.isArray(values)) {
            state[list] = values.map((item: unknown) =>
              typeof item === "string" ? move(item) : item,
            );
          }
        }
      } else if (key === CLOSED && Array.isArray(state.entries)) {
        for (const entry of state.entries) {
          if (!record(entry)) continue;
          moveField(entry.threadRef, "environmentId");
          moveField(entry.snapshot, "automationOwner");
          moveField(entry.surface, "environmentId");
        }
      } else if (key === PANELS) {
        moveKeys(state, "byThreadKey");
      }
    }
    const after = JSON.stringify(value);
    if (after !== original) edits.set(key, { before: raw, after });
  }
  const written: string[] = [];
  try {
    for (const [key, { before, after }] of edits) {
      if (storage.getItem(key) !== before) throw new Error("Saved view changed during import");
      storage.setItem(key, after);
      written.push(key);
    }
  } catch (error) {
    for (const key of written.reverse()) {
      const edit = edits.get(key);
      if (edit && storage.getItem(key) === edit.after) storage.setItem(key, edit.before);
    }
    throw error;
  }
}

function loadReceipt() {
  try {
    const receipt = window.desktopBridge?.getQhConversationImport?.();
    if (!receipt) return null;
    prepareImportedViews(receipt, window.localStorage);
    return receipt;
  } catch {
    // A damaged local file or a full profile must not prevent a normal launch.
    return null;
  }
}

export const qhConversationImport = loadReceipt();

// Only the first landing after the import may restore the previous window. A launch
// carrying its own address (or any later explicit navigation) always takes priority.
let initialView =
  qhConversationImport && !importApplied(qhConversationImport)
    ? qhConversationImport.resume
    : undefined;

export function importedView(
  params: Partial<
    Record<"environmentId" | "threadId" | "linkedEnvironmentId" | "linkedThreadId", string>
  >,
  index: boolean,
) {
  const opened = initialView;
  initialView = undefined;
  if (index && opened) return opened;
  const source = params.environmentId ?? params.linkedEnvironmentId;
  const threadId = params.threadId ?? params.linkedThreadId;
  return source && threadId ? { source, threadId } : null;
}

export function importApplied(receipt: QhConversationImport) {
  return window.localStorage.getItem(APPLIED) === receipt.batch;
}

export function completeImport(receipt: QhConversationImport) {
  try {
    window.localStorage.setItem(APPLIED, receipt.batch);
  } catch {
    // The transform is idempotent. Storage may be writable again on a later startup.
  }
}

export async function importedDestination(
  receipt: QhConversationImport | null,
  source: string,
  threadId: string,
  useOriginal: (source: EnvironmentId) => boolean,
): Promise<EnvironmentId | null> {
  const route = receipt?.routes.find((item) => item.source === source);
  if (!route || useOriginal(route.source)) return null;
  const key = new TextEncoder().encode(`${source}|${threadId}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return route.threads.includes(hash) ? route.destination : null;
}
