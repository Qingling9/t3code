import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { SlidersHorizontalIcon } from "lucide-react";
import { useRef, useState } from "react";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { toastManager } from "../components/ui/toast";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";

interface ConversationModes {
  readonly qhMode?: boolean;
  readonly qhLargeTask?: boolean;
  readonly qhMultiReview?: boolean;
}

function isOn(modes: ConversationModes | null | undefined, key: keyof ConversationModes) {
  return modes?.[key] ?? key === "qhMode";
}

export function QhModeControl({
  threadRef,
  draftId,
  modes,
  compact,
  disabled,
}: {
  threadRef: ScopedThreadRef;
  draftId?: DraftId | null;
  modes: ConversationModes | null | undefined;
  compact: boolean;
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
  const taskControls = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (c) => c?.qhTaskControls === true,
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const blocked = disabled || pending || (!draftId && !canOperate);
  const change = async (key: keyof ConversationModes) => {
    if (blocked || saving.current) return;
    const fail = () =>
      toastManager.add({
        type: "error",
        title: gt`Could not change the switches for this conversation.`,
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
      store.setDraftThreadContext(draftId, { [key]: !isOn(draft, key) });
      return;
    }
    saving.current = true;
    setPending(true);
    try {
      // Each command patches just one field. A second client may change another field concurrently.
      const result = await update({ environmentId, input: { threadId, [key]: !isOn(modes, key) } });
      if (result._tag === "Failure") fail();
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  const options = [
    {
      key: "qhMode",
      label: gt`Qingling mode`,
      supported,
      help: gt`Applies to the next message in this conversation only. Permissions stay the same.`,
    },
    {
      key: "qhLargeTask",
      label: gt`Large task`,
      supported: taskControls,
      help: gt`Use the large-task skill on the computer running this conversation. This does not start a Neon review.`,
    },
    {
      key: "qhMultiReview",
      label: gt`Multi-model review`,
      supported: taskControls,
      help: gt`Ask Neon for one independent opinion per request. The main model weighs it and asks you about material disagreements. This uses Neon quota.`,
    },
  ] as const;
  // A draft moved to an older host must still let its owner undo non-default options.
  const visible = options.filter(
    (item) => item.supported || (draftId && isOn(modes, item.key) !== (item.key === "qhMode")),
  );
  if (!visible.length) return null;
  const switches = visible.map(({ key, label, help }) => (
    <SharedTooltipTrigger
      key={key}
      label={help}
      render={
        <button
          type="button"
          role="switch"
          aria-checked={isOn(modes, key)}
          aria-label={label}
          aria-busy={pending}
          data-qh-mode-switch={key}
          disabled={blocked}
          onClick={() => void change(key)}
        >
          <span>{label}</span>
          <span aria-hidden="true" data-qh-switch-track="" />
        </button>
      }
    />
  ));
  if (!compact || visible.length === 1) return switches;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="icon-sm" variant="ghost" aria-label={gt`Conversation switches`} />}
      >
        <SlidersHorizontalIcon className="size-4" />
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" padding="compact">
        <div className="flex min-w-44 flex-col">{switches}</div>
      </PopoverPopup>
    </Popover>
  );
}
