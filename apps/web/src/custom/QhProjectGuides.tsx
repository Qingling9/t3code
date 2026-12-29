import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { FileTextIcon } from "lucide-react";
import { useState } from "react";

import { joinHostPath } from "../components/files/filePath";
import { useProjectFileQuery } from "../components/files/projectFilesQueryState";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { toastManager } from "../components/ui/toast";
import { useStableCallback } from "../hooks/useStableCallback";

const GUIDE = "项目.md";

export interface QhProjectGuideTarget {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly environmentLabel?: string | null | undefined;
}

function guideKey(target: QhProjectGuideTarget) {
  return JSON.stringify([target.environmentId, target.workspaceRoot]);
}

function guideLabel(target: QhProjectGuideTarget) {
  return `${target.environmentLabel || target.environmentId} · ${target.workspaceRoot}`;
}

function ProjectGuidePreview({
  target,
  fallback,
}: {
  target: QhProjectGuideTarget;
  fallback: string | null | undefined;
}) {
  const gt = useGT();
  const query = useProjectFileQuery(
    target.environmentId,
    target.workspaceRoot,
    GUIDE,
    true,
    undefined,
    true,
  );
  if (query.isMissing && fallback && fallback !== target.workspaceRoot)
    return (
      <ProjectGuidePreview
        key={fallback}
        target={{ ...target, workspaceRoot: fallback }}
        fallback={null}
      />
    );
  if (query.isMissing && fallback === undefined)
    return (
      <DialogPanel>
        <p role="status">{gt`Loading…`}</p>
      </DialogPanel>
    );
  const data = query.data;
  return (
    <DialogPanel>
      <p
        className="select-text wrap-anywhere font-mono text-xs leading-5 text-muted-foreground"
        dir="ltr"
      >
        {joinHostPath(target.workspaceRoot, GUIDE)}
      </p>
      {query.error ? (
        <p role="alert" className="wrap-anywhere text-sm text-destructive-foreground">
          {query.error}
        </p>
      ) : !data ? (
        <p role="status" className="text-sm text-muted-foreground">{gt`Loading…`}</p>
      ) : data.contents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{gt`This file is empty.`}</p>
      ) : (
        <>
          {data.truncated && (
            <p className="text-sm text-warning-foreground">{gt`Only part of the file is shown.`}</p>
          )}
          <pre
            dir="auto"
            className="select-text rounded-lg border bg-background p-4 font-mono text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-foreground"
          >
            {data.contents}
          </pre>
        </>
      )}
    </DialogPanel>
  );
}

interface GuideDialogState {
  targets: readonly QhProjectGuideTarget[];
  selected: QhProjectGuideTarget | null;
  fallback: string | null | undefined;
}

export function useQhProjectGuides() {
  const gt = useGT();
  const [state, setState] = useState<GuideDialogState | null>(null);
  const selectGuide = useStableCallback(
    (targets: readonly QhProjectGuideTarget[], selected: QhProjectGuideTarget | null) => {
      const lookup = window.desktopBridge?.getQhProjectGuideRoot;
      const next = { targets, selected, fallback: selected && lookup ? undefined : null };
      setState(next);
      if (!selected || !lookup) return;
      const { environmentId, workspaceRoot } = selected;
      void lookup({ environmentId, workspaceRoot })
        .catch(() => null)
        .then((fallback) => {
          setState((current) => (current === next ? { ...next, fallback } : current));
        });
    },
  );
  const openProjectGuides = useStableCallback((projects: readonly QhProjectGuideTarget[]) => {
    const unique = new Map<string, QhProjectGuideTarget>();
    for (const project of projects) {
      if (project.workspaceRoot.trim()) unique.set(guideKey(project), project);
    }
    const targets = [...unique.values()];
    if (targets.length) selectGuide(targets, targets.length === 1 ? targets[0]! : null);
  });
  const canOpenGlobalAgents =
    typeof window !== "undefined" && typeof window.desktopBridge?.openQhGlobalAgents === "function";
  const openGlobalAgents = useStableCallback(async () => {
    const result = await window.desktopBridge?.openQhGlobalAgents?.().catch(() => "failed");
    if (result !== "opened") {
      toastManager.add({
        type: "error",
        title:
          result === "missing"
            ? gt`Global AGENTS.md was not found on this computer.`
            : gt`Could not open the local AGENTS.md in Notepad.`,
      });
    }
  });
  const selected = state?.selected;
  const dialog = state ? (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) setState(null);
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <FileTextIcon aria-hidden className="size-5 text-muted-foreground" />
              {GUIDE}
            </span>
          </DialogTitle>
          <DialogDescription>
            {gt`Read-only`}
            {state.targets.length === 1 && selected && (
              <>
                {" "}
                · <bdi>{selected.environmentLabel || selected.environmentId}</bdi>
              </>
            )}
          </DialogDescription>
          {state.targets.length > 1 && (
            <Select
              value={selected ? guideKey(selected) : null}
              onValueChange={(value) => {
                const match = state.targets.find((target) => guideKey(target) === value);
                if (match) selectGuide(state.targets, match);
              }}
            >
              <SelectTrigger aria-label={gt`Choose a project`}>
                <SelectValue>{selected ? guideLabel(selected) : gt`Choose a project`}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {state.targets.map((target) => (
                  <SelectItem key={guideKey(target)} value={guideKey(target)}>
                    <span className="block wrap-anywhere">{guideLabel(target)}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </DialogHeader>
        {selected && (
          <ProjectGuidePreview
            key={guideKey(selected)}
            target={selected}
            fallback={state.fallback}
          />
        )}
        <DialogFooter variant="bare">
          <DialogClose render={<Button type="button" size="sm" variant="outline" />}>{gt({
            context: "button, closes the dialog",
          })`Close`}</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  ) : null;
  return { openProjectGuides, dialog, openGlobalAgents, canOpenGlobalAgents };
}
