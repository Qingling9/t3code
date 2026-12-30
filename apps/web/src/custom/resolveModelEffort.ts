import { formatSelectedEffort } from "@t3tools/client-runtime/state/thread-execution";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";

interface DispatchEffort {
  slug: string | null | undefined;
  selection?: ModelSelection | null | undefined;
  runSelection?: ModelSelection | undefined;
  panelSelection?: ModelSelection | null | undefined;
  dispatchInstanceId?: ModelSelection["instanceId"] | undefined;
  descriptors?: Parameters<typeof formatSelectedEffort>[1];
}

/** A parent's setting is context, never evidence about a child's actual execution. */
export function resolveModelEffort({
  slug,
  selection,
  runSelection,
  panelSelection,
  dispatchInstanceId,
  descriptors,
}: DispatchEffort) {
  const explicit =
    selection?.model === slug ? formatSelectedEffort(selection ?? undefined, descriptors) : null;
  if (explicit) return { effort: explicit, source: "task" } as const;
  if (
    slug &&
    dispatchInstanceId &&
    (!selection || (selection.instanceId === dispatchInstanceId && selection.model === slug))
  ) {
    for (const [source, candidate] of [
      ["run", runSelection],
      ["panel", panelSelection],
    ] as const) {
      if (candidate?.model !== slug || candidate.instanceId !== dispatchInstanceId) continue;
      const effort = formatSelectedEffort(candidate, descriptors);
      if (effort) return { effort, source };
    }
  }
  return { effort: null, source: "none" } as const;
}
