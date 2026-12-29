import * as Effect from "effect/Effect";
import type { QhInstructionEntry } from "@t3tools/contracts/orchestrationV2";

interface Source {
  readonly home: string;
  readonly hooks: (
    cwd: string,
  ) => Effect.Effect<{ entries: QhInstructionEntry[]; partial: boolean } | null>;
}

// A scoped lookup for the already configured provider instance. Never launch a binary
// supplied by a client, retain a retired account, or disclose a hook action/command.
const live = new Map<string, Source>();

export const attachQhCodexSource = (id: string, source: Source) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      live.set(id, source);
      return source;
    }),
    (previous) =>
      Effect.sync(() => {
        if (live.get(id) === previous) live.delete(id);
      }),
  );
export const getQhCodexSource = (id: string) => live.get(id);
