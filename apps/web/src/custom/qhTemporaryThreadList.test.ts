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

it("separates local and remote automation even when children are folded under their parents", () => {
  const agent = makeThreadFixture({ id: ThreadId.make("automated") });
  const local = {
    ...agent,
    source: { ...agent.source, createdBy: "agent" as const, creationSource: "mcp" as const },
  };
  const linked = {
    ...local,
    environmentId: EnvironmentId.make("peer"),
    delegatedFrom: {
      environmentId: regular.environmentId,
      threadId: regular.id,
      title: regular.title,
    },
  };
  const child = {
    ...local,
    id: ThreadId.make("child"),
    lineage: {
      ...local.lineage,
      parentThreadId: regular.id,
      relationshipToParent: "subagent" as const,
    },
  };
  const handoff = { ...local, id: ThreadId.make("thread:import:move") };
  const side = {
    ...local,
    id: ThreadId.make("side"),
    lineage: { ...local.lineage, sideChat: true },
  };
  const hidden = {
    ...local,
    id: ThreadId.make("out-of-scope"),
    projectId: ProjectId.make("not-shown"),
  };
  const opted = { ...local, id: ThreadId.make("temp"), qhTemporarySince: since };
  const visible = [local, regular, handoff, opted];
  const partition = {
    visibleThreads: visible,
    searchableThreads: visible,
    pinnedThreads: visible,
    workingThreads: visible,
    activeThreads: visible,
    settledThreads: visible,
    snoozedThreads: visible,
  };
  const result = splitTemporaryThreads(
    partition,
    [
      ...visible,
      linked,
      child,
      side,
      hidden,
      { ...local, archivedAt: since },
      { ...linked, deletedAt: since },
    ],
    new Set([local, linked].map((t) => `${t.environmentId}:${t.projectId}`)),
  );
  expect(result.automaticThreads).toEqual([local, linked, child]);
  expect(result.temporaryThreads).toEqual([opted]);
  for (const rows of [
    result.pinnedThreads,
    result.activeThreads,
    result.workingThreads,
    result.snoozedThreads,
    result.settledThreads,
  ])
    expect(rows).toEqual([regular, handoff]);
  expect(result.searchableThreads).toBe(visible);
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
