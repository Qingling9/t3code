import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../test-fixtures";
import { splitTemporaryThreads, temporaryRows } from "./qhTemporaryThreadList";

const since = "2026-12-28T05:00:00.000Z";
const temp = makeThreadFixture({ qhTemporarySince: since });
const regular = makeThreadFixture({ id: ThreadId.make("ordinary") });

it("keeps temporary threads searchable without duplicating them in any ordinary shelf", () => {
  const rows = [temp, regular];
  const result = splitTemporaryThreads({
    visibleThreads: rows,
    searchableThreads: rows,
    activeThreads: rows,
    pinnedThreads: rows,
    workingThreads: rows,
    snoozedThreads: rows,
    settledThreads: rows,
  });
  expect(result.temporaryThreads).toEqual([temp]);
  for (const shelf of [
    result.pinnedThreads,
    result.activeThreads,
    result.workingThreads,
    result.snoozedThreads,
    result.settledThreads,
  ])
    expect(shelf).toEqual([regular]);
  expect(result.visibleThreads).toBe(rows);
  expect(result.searchableThreads).toBe(rows);
});

it("deduplicates restored rows by environment while respecting archived scope, cancellation and removal", () => {
  const remote = EnvironmentId.make("remote");
  const qhTemporarySince = DateTime.makeUnsafe(since);
  const archived = { ...temp.source, archivedAt: qhTemporarySince, qhTemporarySince };
  const snapshot = {
    schemaVersion: 1,
    snapshotSequence: 1,
    projects: [],
    threads: [
      archived,
      { ...archived, id: ThreadId.make("gone"), deletedAt: qhTemporarySince },
      { ...archived, id: ThreadId.make("cancelled"), qhTemporarySince: null },
      { ...archived, id: ThreadId.make("other"), projectId: ProjectId.make("other") },
      { ...regular.source, archivedAt: qhTemporarySince },
    ],
  };
  const pages = [temp.environmentId, remote, EnvironmentId.make("hidden")].map((environmentId) => ({
    environmentId,
    snapshot,
  }));
  const permitted = new Set([temp.environmentId, remote]);
  const scope = new Set(pages.map(({ environmentId }) => `${environmentId}:${temp.projectId}`));
  const rows = temporaryRows([temp], pages, permitted, scope);
  expect(rows.map((row) => row.environmentId)).toEqual([temp.environmentId, remote]);
  expect(rows[0]).toBe(temp);
  expect(rows[1]?.archivedAt).toBe(since);
  expect(temporaryRows([], pages, new Set(), scope)).toEqual([]);
});
