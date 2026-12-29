import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { TimerIcon, TimerOffIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

interface TemporaryThreadProps {
  threadRef: ScopedThreadRef;
  draftId?: DraftId | null;
  temporary: boolean;
  disabled: boolean;
  composer?: boolean;
  iconOnly?: boolean;
  archiveRow?: { title: string; refresh: () => void };
}

export function QhTemporaryThreadControl({
  threadRef,
  draftId,
  temporary,
  disabled,
  composer,
  iconOnly,
  archiveRow,
}: TemporaryThreadProps) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const errorToast = useRef<string | null>(null);
  const { environmentId, threadId } = threadRef;
  const config = serverEnvironment.configValueAtom(environmentId);
  const supported = useAtomValue(config, (value) => value?.qhTemporaryThreads === true);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  // A draft can move to a host that has no retention policy. It must still be possible to opt out.
  const canChange = (supported && canOperate) || Boolean(draftId && temporary);
  if (!temporary && !canChange) return null;
  const change = async () => {
    if (saving || disabled || !canChange) return;
    if (errorToast.current !== null) {
      toastManager.close(errorToast.current);
      errorToast.current = null;
    }
    const failure = gt`Could not change temporary mode`;
    if ((!draftId || !temporary) && appAtomRegistry.get(config)?.qhTemporaryThreads !== true) {
      errorToast.current = toastManager.add({ type: "error", title: failure });
      return;
    }
    if (draftId) {
      const store = useComposerDraftStore.getState();
      const draft = store.getDraftSession(draftId);
      if (
        !draft ||
        draft.promotedTo ||
        draft.threadId !== threadId ||
        draft.environmentId !== environmentId
      ) {
        errorToast.current = toastManager.add({ type: "error", title: failure });
        return;
      }
      store.setDraftThreadContext(draftId, { qhTemporary: !draft.qhTemporary });
      setOpen(false);
      return;
    }
    setSaving(true);
    const result = await update({ environmentId, input: { threadId, qhTemporary: !temporary } });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        errorToast.current = toastManager.add({
          type: "error",
          title: failure,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        });
      }
      return;
    }
    // The shell or refreshed archive owns the badge. Never assume a remote write succeeded locally.
    archiveRow?.refresh();
    setOpen(false);
  };
  const label = gt`Temporary thread`;
  const keep = gt`Turn off temporary mode`;
  if (archiveRow) {
    if (!canChange) return null;
    return (
      <SharedTooltipTrigger
        label={keep}
        render={
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={gt`Turn off temporary mode for ${{ title: archiveRow.title }}`}
            disabled={disabled || saving}
            onClick={() => void change()}
          />
        }
      >
        <TimerOffIcon aria-hidden className="size-3.5" />
      </SharedTooltipTrigger>
    );
  }
  const retention = gt`After 24 hours without messages or active tasks, this thread is archived. After 7 more days without messages, it is permanently deleted. Time with the host turned off counts toward both periods.`;
  if (composer) {
    const action = temporary ? keep : gt`Make temporary`;
    return (
      <SharedTooltipTrigger
        align="start"
        label={
          <span className="block max-w-64">
            <strong className="mb-1 block">{action}</strong>
            {retention}
          </span>
        }
        render={
          <Button
            type="button"
            aria-label={action}
            aria-pressed={temporary}
            data-qh-temporary={temporary}
            disabled={disabled || saving || !canChange}
            size="sm"
            className="me-1.5 shrink-0"
            variant={temporary ? "warning-outline" : "outline"}
            onClick={() => void change()}
          />
        }
      >
        {temporary ? (
          <TimerIcon aria-hidden className="size-4" />
        ) : (
          <TimerOffIcon aria-hidden className="size-4" />
        )}
        <span className="hidden @min-[32rem]/composer-footer:inline">{gt`Temporary`}</span>
      </SharedTooltipTrigger>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        label={label}
        render={
          <PopoverTrigger
            aria-label={label}
            aria-pressed={temporary}
            data-qh-temporary={temporary}
            render={
              <Button
                type="button"
                size="sm"
                variant={temporary ? "warning-outline" : "ghost-muted"}
                className="me-1.5 shrink-0 [-webkit-app-region:no-drag]"
              />
            }
          />
        }
      >
        {temporary ? (
          <TimerIcon aria-hidden className="size-4" />
        ) : (
          <TimerOffIcon aria-hidden className="size-4" />
        )}
        {temporary && !iconOnly ? <span className="hidden lg:inline">{gt`Temporary`}</span> : null}
      </SharedTooltipTrigger>
      <PopoverPopup align="start" width="md" className="max-w-[calc(100vw-1.5rem)]" touchBackdrop>
        <PopoverTitle>{label}</PopoverTitle>
        <p className="mt-2 text-sm leading-5 text-muted-foreground">{retention}</p>
        <p className="mt-2 text-sm leading-5">
          {!supported && draftId
            ? gt`This environment does not support temporary threads. Switch environments or turn off temporary mode before sending.`
            : gt`You can turn this off at any time before deletion, even in the archive.`}
        </p>
        {canChange ? (
          <div className="mt-3 flex justify-end">
            <Button
              type="button"
              size="sm"
              variant={temporary ? "outline" : "warning-outline"}
              disabled={disabled || saving}
              onClick={() => void change()}
            >
              {temporary ? keep : gt`Make temporary`}
            </Button>
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
