import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { toastManager } from "../components/ui/toast";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";

export function QhModeControl({
  threadRef,
  draftId,
  enabled,
  disabled,
}: {
  threadRef: ScopedThreadRef;
  draftId?: DraftId | null;
  enabled: boolean;
  disabled: boolean;
}) {
  const gt = useGT();
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const { environmentId, threadId } = threadRef;
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (c) => c?.qhModeControl === true,
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  if (!supported && (!draftId || enabled)) return null;
  const blocked = disabled || pending || (!draftId && !canOperate);
  const change = async () => {
    if (blocked || saving.current) return;
    const fail = () =>
      toastManager.add({
        type: "error",
        title: gt`Could not change Qingling mode in this conversation.`,
      });
    if (draftId) {
      const store = useComposerDraftStore.getState();
      const draft = store.getDraftSession(draftId);
      if (
        !draft ||
        draft.promotedTo ||
        draft.threadId !== threadId ||
        draft.environmentId !== environmentId
      ) {
        fail();
        return;
      }
      store.setDraftThreadContext(draftId, { qhMode: draft.qhMode === false });
      return;
    }
    saving.current = true;
    setPending(true);
    try {
      const result = await update({ environmentId, input: { threadId, qhMode: !enabled } });
      if (result._tag === "Failure") fail();
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  const label = gt`Qingling mode`;
  const help = gt`Applies to the next message in this conversation only. Permissions stay the same.`;
  return (
    <SharedTooltipTrigger
      label={help}
      render={
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={label}
          aria-busy={pending}
          data-qh-mode-switch=""
          disabled={blocked}
          onClick={() => void change()}
        >
          <span>{label}</span>
          <span aria-hidden="true" data-qh-switch-track="" />
        </button>
      }
    />
  );
}
