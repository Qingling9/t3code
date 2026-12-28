import {
  ConnectionTransientError,
  RelayConnectionTarget,
  PrimaryConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ConnectionCatalogDocument, Persistence } from "@t3tools/client-runtime/platform";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { afterEach, vi } from "vite-plus/test";

import * as ConnectionStorage from "./storage";
import { importedDestination, prepareImportedViews } from "../custom/qhImportedConversations";

const emptyCatalog = {
  schemaVersion: 1,
  targets: [],
  profiles: [],
  credentials: [],
  remoteDpopTokens: [],
  disabledEnvironmentIds: [],
  pinnedEnvironmentIds: [],
} as const;
const decodeCatalog = Schema.decodeUnknownSync(Schema.fromJsonString(ConnectionCatalogDocument));
const encodeCatalog = Schema.encodeSync(Schema.fromJsonString(ConnectionCatalogDocument));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ConnectionStorage.makeCatalogStore", () => {
  it.effect("quarantines malformed catalogs and starts from an empty document", () =>
    Effect.gen(function* () {
      const writes: string[] = [];
      const quarantined: string[] = [];
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.succeed("{not-json"),
        write: (raw) => Effect.sync(() => writes.push(raw)),
        quarantine: (raw) => Effect.sync(() => quarantined.push(raw)),
      });

      expect(yield* store.read).toEqual(emptyCatalog);
      expect(quarantined).toEqual(["{not-json"]);
      expect(writes).toHaveLength(1);
      expect(decodeCatalog(writes[0]!)).toEqual(emptyCatalog);
    }),
  );

  it.effect("does not hide catalog read failures", () =>
    Effect.gen(function* () {
      const failure = new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: "permission denied",
      });
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.fail(failure),
        write: () => Effect.void,
      });

      expect(yield* Effect.flip(store.read)).toBe(failure);
    }),
  );

  it.effect("a write keeps what another tab stored after this tab last read", () =>
    Effect.gen(function* () {
      let stored = encodeCatalog(emptyCatalog);
      const backend = {
        read: Effect.sync(() => stored),
        write: (raw: string) => Effect.sync(() => void (stored = raw)),
      };
      const first = yield* ConnectionStorage.makeCatalogStore(backend);
      const second = yield* ConnectionStorage.makeCatalogStore(backend);
      yield* second.read;
      const removed = EnvironmentId.make("removed");

      yield* first.update((document) => ({ ...document, removedEnvironmentIds: [removed] }));
      yield* second.update((document) => ({ ...document, disabledEnvironmentIds: [removed] }));

      expect(decodeCatalog(stored)).toMatchObject({
        disabledEnvironmentIds: [removed],
        removedEnvironmentIds: [removed],
      });
      expect((yield* first.read).disabledEnvironmentIds).toEqual([]);
      expect((yield* first.readStored).disabledEnvironmentIds).toEqual([removed]);
    }),
  );
});

describe("IndexedDB connection recovery", () => {
  it.effect("reopens after a forced close and finalizes the current connection", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const makeDatabase = () =>
        Object.assign(new EventTarget(), {
          close: vi.fn(),
          transaction: () => ({
            objectStore: () => ({
              get: () => {
                const request = Object.assign(new EventTarget(), {
                  result: undefined,
                  error: null,
                });
                queueMicrotask(() => request.dispatchEvent(new Event("success")));
                return request;
              },
            }),
          }),
        }) as unknown as IDBDatabase;
      const first = makeDatabase();
      const second = makeDatabase();
      const databases = [first, second];
      let openCount = 0;
      const open = vi.fn(() => {
        const request = Object.assign(new EventTarget(), {
          result: databases[openCount++],
          error: null,
        });
        queueMicrotask(() => request.dispatchEvent(new Event("success")));
        return request;
      });
      vi.stubGlobal("indexedDB", { open });

      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        const environmentId = EnvironmentId.make("env");
        const threadId = ThreadId.make("thread");
        expect(Option.isNone(yield* cache.loadThread(environmentId, threadId))).toBe(true);
        expect(open).toHaveBeenCalledTimes(1);

        first.dispatchEvent(new Event("close"));
        const recovered = yield* Effect.all(
          [cache.loadThread(environmentId, threadId), cache.loadThread(environmentId, threadId)],
          { concurrency: 2 },
        );
        expect(recovered.every(Option.isNone)).toBe(true);
        expect(open).toHaveBeenCalledTimes(2);
      }).pipe(Effect.provide(ConnectionStorage.layer));

      expect(first.close).not.toHaveBeenCalled();
      expect(second.close).toHaveBeenCalledOnce();
    }),
  );
});

describe("browser GitHub routing permissions", () => {
  it.effect("revokes across runtimes before storage events and resists stale catalog writes", () =>
    Effect.gen(function* () {
      const values = new Map<string, string>();
      const localStorage: Storage = {
        get length() {
          return values.size;
        },
        key: (index) => [...values.keys()][index] ?? null,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
        removeItem: (key) => {
          values.delete(key);
        },
        clear: () => {
          values.clear();
        },
      };
      const firstBrowser = Object.assign(new EventTarget(), { localStorage });
      const secondBrowser = Object.assign(new EventTarget(), { localStorage });
      const first = ConnectionStorage.makeBrowserPullRequestRoutingPermissions(firstBrowser);
      const second = ConnectionStorage.makeBrowserPullRequestRoutingPermissions(secondBrowser);
      const entry = {
        target: new PrimaryConnectionTarget({
          environmentId: EnvironmentId.make("first"),
          label: "First",
          httpBaseUrl: "http://localhost:3000",
          wsBaseUrl: "ws://localhost:3000",
        }),
        profile: Option.none(),
        enabled: true,
      };
      const other = {
        ...entry,
        target: new PrimaryConnectionTarget({
          ...entry.target,
          environmentId: EnvironmentId.make("second"),
        }),
      };
      expect(yield* first.get(entry)).toBe("off");
      yield* first.set(entry, "read-write");
      expect(yield* second.get(entry)).toBe("read-write");
      const oldPermissions = Option.getOrThrow(yield* Stream.runHead(first.changes));
      const staleCatalog = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.succeed(
          encodeCatalog({ ...emptyCatalog, githubRoutingPermissions: oldPermissions }),
        ),
        write: () => Effect.void,
      });
      yield* staleCatalog.read;
      const listening = yield* Deferred.make<void>();
      const revoked = yield* Deferred.make<void>();
      yield* second.changes.pipe(
        Stream.runForEach((permissions) =>
          Deferred.succeed(permissions.length > 0 ? listening : revoked, undefined),
        ),
        Effect.forkChild,
      );
      yield* Deferred.await(listening);

      yield* first.set(entry, "off");
      expect(yield* second.get(entry)).toBe("off");
      secondBrowser.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
      yield* Deferred.await(revoked);
      yield* second.set(other, "read");
      yield* staleCatalog.update((document) => ({ ...document, accountId: "updated" }));
      expect(yield* second.get(entry)).toBe("off");
      expect(yield* first.get(other)).toBe("read");
      expect(
        yield* ConnectionStorage.makeBrowserPullRequestRoutingPermissions(firstBrowser).get(entry),
      ).toBe("off");

      yield* first.set(entry, "read-write");
      yield* second.forget(entry.target.environmentId);
      expect(yield* first.get(entry)).toBe("off");
      expect(yield* first.get(other)).toBe("read");
      vi.spyOn(localStorage, "setItem").mockImplementation(() => {
        throw new Error("Storage unavailable");
      });
      expect(yield* first.set(entry, "read-write").pipe(Effect.flip)).toBeInstanceOf(
        ConnectionTransientError,
      );
      expect(yield* second.get(entry)).toBe("off");
    }),
  );
});

describe("QH conversation import", () => {
  const home = EnvironmentId.make("home");
  const source = EnvironmentId.make("old");
  const remote = EnvironmentId.make("remote");
  const other = EnvironmentId.make("other");
  const saved = {
    ...emptyCatalog,
    targets: [source, remote, other].map(
      (environmentId) => new RelayConnectionTarget({ environmentId, label: environmentId }),
    ),
    pinnedEnvironmentIds: [remote],
    disabledEnvironmentIds: [other],
  };
  // SHA-256 of "old|copied", in the same format as the local import receipt.
  const receipt = {
    version: 1,
    batch: "b".repeat(32),
    host: home,
    routes: [
      {
        source,
        destination: remote,
        threads: ["5384b52f638684f65d7fc2d2757e17680f9fa280f47946424c6142dd8b3f8f25"],
      },
    ],
  } as const;

  it("keeps saved connections and unrelated settings, and never retires a source without a usable destination", () => {
    expect(ConnectionStorage.retireImportedSources(saved, receipt)).toEqual({
      ...saved,
      disabledEnvironmentIds: [other, source],
    });
    const disabled = { ...saved, disabledEnvironmentIds: [remote] };
    expect(ConnectionStorage.retireImportedSources(disabled, receipt)).toBe(disabled);
    const missing = { ...saved, targets: saved.targets.slice(0, 1) };
    expect(ConnectionStorage.retireImportedSources(missing, receipt)).toBe(missing);
  });

  it("only follows a matching environment and copied ID while the original is switched off", async () => {
    const off = () => false;
    expect(await importedDestination(receipt, source, "copied", off)).toBe(remote);
    expect(await importedDestination(receipt, other, "copied", off)).toBeNull();
    expect(await importedDestination(receipt, source, "new", off)).toBeNull();
    expect(await importedDestination(receipt, source, "copied", () => true)).toBeNull();
    expect(await importedDestination(null, source, "copied", off)).toBeNull();
  });

  it("moves a draft's actual destination once without rewriting its text, source paths or queued actions", () => {
    const key = "t3code:composer-drafts:v1";
    const body = { prompt: "old:copied", attachments: [{ name: "old:file" }] };
    const draft = {
      environmentId: source,
      projectId: "project",
      logicalProjectKey: "old:C:/work",
      environmentSelection: "auto",
      worktreePath: "C:/work",
    };
    const entries = new Map([
      [
        key,
        JSON.stringify({
          version: 9,
          state: {
            draftsByThreadKey: { draft: body },
            draftThreadsByThreadKey: { draft },
            logicalProjectDraftThreadKeyByLogicalProjectKey: { "old:C:/work": "draft" },
          },
        }),
      ],
      ["t3code:last-used-project:v1", JSON.stringify("old:project")],
      ["t3code:thread-triage-outbox", JSON.stringify({ environmentId: source })],
      [
        "t3code:closed-views:v2",
        JSON.stringify({
          state: { entries: [{ threadRef: { environmentId: source, threadId: "copied" } }] },
        }),
      ],
    ]);
    const storage = {
      getItem: (k: string) => entries.get(k) ?? null,
      setItem: (k: string, v: string) => {
        entries.set(k, v);
      },
    };
    const before = new Map(entries);
    expect(() =>
      prepareImportedViews(receipt, {
        ...storage,
        setItem: (k, v) => {
          if (k === "t3code:last-used-project:v1") throw new Error("No space");
          storage.setItem(k, v);
        },
      }),
    ).toThrow("No space");
    expect(entries).toEqual(before);
    prepareImportedViews(receipt, storage);
    const written = new Map(entries);
    prepareImportedViews(receipt, storage);
    expect(entries).toEqual(written);
    expect(JSON.parse(entries.get(key)!)).toEqual({
      version: 9,
      state: {
        draftsByThreadKey: { draft: body },
        draftThreadsByThreadKey: {
          draft: {
            ...draft,
            environmentId: remote,
            logicalProjectKey: "remote:C:/work",
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          },
        },
        logicalProjectDraftThreadKeyByLogicalProjectKey: { "remote:C:/work": "draft" },
      },
    });
    expect(entries.get("t3code:last-used-project:v1")).toBe(JSON.stringify("remote:project"));
    expect(entries.get("t3code:thread-triage-outbox")).toBe(
      before.get("t3code:thread-triage-outbox"),
    );
    expect(entries.get("t3code:closed-views:v2")).toContain('"environmentId":"remote"');
  });
});
