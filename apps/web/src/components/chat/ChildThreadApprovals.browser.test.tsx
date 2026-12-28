import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";

const state = vi.hoisted(() => ({ respond: vi.fn(), approvalsAtom: null as unknown }));

vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/threads", () => ({
  childThreadApprovalsAtom: () => state.approvalsAtom,
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup(supportsFeedback = false) {
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Compile task",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: "Run compiler",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
        supportsFeedback,
      },
    },
  ]);
  return thread;
}

it("shows a failed decision and clears the error when the user retries", async () => {
  const thread = setup();
  await using screen = await render(
    <ChildThreadApprovals threadRef={thread} onOpenThread={() => {}} />,
  );
  await expect
    .element(screen.getByRole("textbox", { name: "Approval feedback" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("keeps an editable, independent reason across a failed child approval and sends it only on decline", async () => {
  const thread = setup(true);
  useComposerDraftStore.getState().setPrompt(thread, "Keep my unsent message");
  await using screen = await render(
    <ChildThreadApprovals threadRef={thread} onOpenThread={() => {}} />,
  );
  const field = screen.getByRole("textbox", { name: "Approval feedback" });
  await field.fill("Skip compilation");
  await screen.getByRole("button", { name: "Include draft" }).click();
  const expected = "Skip compilation\nKeep my unsent message";
  await expect.element(field).toHaveValue(expected);
  expect(state.respond).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Decline with feedback" }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await expect.element(field).toHaveValue(expected);
  expect(state.respond).toHaveBeenCalledWith({
    environmentId: thread.environmentId,
    input: {
      threadId: thread.threadId,
      requestId: "approval",
      decision: "decline",
      feedback: expected,
    },
  });
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  expect(state.respond).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: { threadId: thread.threadId, requestId: "approval", decision: "accept" },
  });
  expect(useComposerDraftStore.getState().getComposerDraft(thread)?.prompt).toBe(
    "Keep my unsent message",
  );
});
