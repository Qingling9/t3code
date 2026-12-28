import { CommandId } from "@t3tools/contracts/baseSchemas";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { OrchestratorV2, type OrchestratorV2Shape } from "./Orchestrator.ts";
import { canExpireQhThread, listQhExpiryCandidates } from "./QhTemporaryThreads.ts";

// Use wall time on the owning environment, including shutdowns. The next sweep only deletes
// after the archive event has committed and seven complete days have elapsed since it was due.
export const sweep = Effect.fn("QhTemporaryThreadService.sweep")(function* (
  orchestrator: Pick<OrchestratorV2Shape, "dispatch">,
) {
  const now = yield* DateTime.now;
  const random = yield* SecureRandom.SecureRandom;
  const candidates = yield* listQhExpiryCandidates(now);
  let archived = 0;
  let deleted = 0;
  for (const { threadId, guard } of candidates) {
    // Avoid dispatching commands and creating receipts on every tick for active threads.
    const ready = yield* canExpireQhThread(threadId, guard, now).pipe(Effect.result);
    if (ready._tag === "Failure") {
      yield* Effect.logWarning("Skipped an unreadable temporary conversation during cleanup");
      continue;
    }
    if (!ready.success) continue;
    const commandId = CommandId.make(`server:qh-expiry:${yield* random.uuidV4()}`);
    const type = guard.archivedAt === null ? "thread.archive" : "thread.delete";
    const outcome = yield* orchestrator
      .dispatch({
        type,
        commandId,
        threadId,
        qhExpiryGuard: guard,
      })
      .pipe(Effect.result);
    if (outcome._tag === "Failure") {
      yield* Effect.logWarning(
        "Could not expire a temporary conversation. Will retry on a later pass.",
      );
      continue;
    }
    if (outcome.success.storedEvents.length === 0) continue;
    if (type === "thread.archive") archived++;
    else deleted++;
  }
  return { archived, deleted };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* OrchestratorV2;
    yield* sweep(orchestrator).pipe(
      Effect.catchCause(() => Effect.logWarning("Temporary conversation cleanup was deferred")),
      Effect.repeat(Schedule.spaced("1 minute")),
      Effect.forkScoped,
    );
  }),
);
