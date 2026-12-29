import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { createOrchestrationEnvironmentAtoms } from "@t3tools/client-runtime/state/orchestration";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentShell } from "./shell";

export const orchestrationEnvironment = createOrchestrationEnvironmentAtoms(connectionAtomRuntime, {
  shellState: environmentShell.stateValueAtom,
});

export const threadTitlesRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:thread-titles-read",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadTitles,
});

export const qhTitleHistoryRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:qh-title-history",
  tag: ORCHESTRATION_V2_WS_METHODS.getQhTitleHistory,
});

export const qhInstructionsRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:qh-instructions",
  tag: ORCHESTRATION_V2_WS_METHODS.getQhInstructions,
});

export const qhContextRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:qh-context",
  tag: ORCHESTRATION_V2_WS_METHODS.getQhContext,
});

export const qhGuideReview = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:qh-guide-review",
  tag: ORCHESTRATION_V2_WS_METHODS.reviewQhGuide,
});

export const qhDeletedThreadsRead = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:orchestration:qh-deleted-threads",
  tag: ORCHESTRATION_V2_WS_METHODS.getQhDeletedThreads,
});
