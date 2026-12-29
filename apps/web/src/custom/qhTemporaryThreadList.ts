import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isAutomaticallyCreatedThread } from "@t3tools/client-runtime/state/thread-list";
import type { ArchivedSnapshotEntry } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

type Rows = readonly EnvironmentThreadShell[];

/** Keep the full, permission-filtered partition for global search and attention tracking. */
export function splitTemporaryThreads<
  T extends {
    visibleThreads: Rows;
    pinnedThreads: Rows;
    activeThreads: Rows;
    workingThreads: Rows;
    snoozedThreads: Rows;
    settledThreads: Rows;
  },
>(
  partition: T,
  // Child and cross-environment tasks can be absent from the top-level inbox.
  accessible: Rows = partition.visibleThreads,
  projectScope: ReadonlySet<string> | null = null,
) {
  const temporaryThreads: EnvironmentThreadShell[] = [];
  const automaticThreads: EnvironmentThreadShell[] = [];
  for (const thread of accessible) {
    if (thread.archivedAt != null || thread.deletedAt != null) continue;
    if (projectScope && !projectScope.has(`${thread.environmentId}:${thread.projectId}`)) continue;
    if (thread.qhTemporarySince != null) temporaryThreads.push(thread);
    else if (isAutomaticallyCreatedThread(thread)) automaticThreads.push(thread);
  }
  automaticThreads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const ordinary = (rows: Rows) =>
    temporaryThreads.length === 0 && automaticThreads.length === 0
      ? rows
      : rows.filter(
          (thread) => thread.qhTemporarySince == null && !isAutomaticallyCreatedThread(thread),
        );
  return {
    ...partition,
    temporaryThreads,
    automaticThreads,
    pinnedThreads: ordinary(partition.pinnedThreads),
    activeThreads: ordinary(partition.activeThreads),
    workingThreads: ordinary(partition.workingThreads),
    snoozedThreads: ordinary(partition.snoozedThreads),
    settledThreads: ordinary(partition.settledThreads),
  };
}

export function temporaryRows(
  active: Rows,
  archive: readonly ArchivedSnapshotEntry[],
  readable: ReadonlySet<EnvironmentId>,
  projectScope: ReadonlySet<string> | null,
) {
  const rows = new Map<string, EnvironmentThreadShell>();
  const add = (thread: EnvironmentThreadShell) => {
    if (thread.deletedAt != null || thread.qhTemporarySince == null) return;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (!rows.has(key)) rows.set(key, thread);
  };
  // During restore a live shell wins over an older archive snapshot.
  for (const thread of active) add(thread);
  for (const { environmentId, snapshot } of archive) {
    if (!readable.has(environmentId)) continue;
    for (const thread of snapshot.threads) {
      if (thread.qhTemporarySince == null || thread.archivedAt == null || thread.deletedAt != null)
        continue;
      if (projectScope !== null && !projectScope.has(`${environmentId}:${thread.projectId}`))
        continue;
      add(presentThreadShell(environmentId, thread));
    }
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(a.archivedAt !== null) - Number(b.archivedAt !== null) ||
      (b.archivedAt ?? b.updatedAt).localeCompare(a.archivedAt ?? a.updatedAt),
  );
}
