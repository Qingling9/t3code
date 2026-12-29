import { useAtomValue } from "@effect/atom-react";
import { AuthFilesystemWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { QhGuideReview } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { BookMarkedIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getProjectFileQueryAtom } from "../components/files/projectFilesQueryState";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { qhGuideReview } from "../state/orchestration";
import { useAtomCommand } from "../state/use-atom-command";
import { useQhProjectGuides } from "./QhProjectGuides";
import { useQhInspection } from "./useQhInspection";
import {
  dismissQhRule,
  qhRuleIdea,
  subscribeRuleIdeas,
  type QhRuleIdea,
} from "./qhRuleSuggestions";

export function QhGuidePrompt({
  thread,
  projectId,
  title,
}: {
  thread: ScopedThreadRef;
  projectId: ProjectId;
  title: string;
}) {
  const idea = useSyncExternalStore(subscribeRuleIdeas, () => qhRuleIdea(thread, projectId));
  if (!idea) return null;
  return <Review key={idea.key} thread={thread} idea={idea} title={title} />;
}

function Review({
  thread,
  idea,
  title,
}: {
  thread: ScopedThreadRef;
  idea: QhRuleIdea;
  title: string;
}) {
  const gt = useGT();
  const { environmentId, threadId } = thread;
  const { allowed } = useQhInspection(environmentId);
  const guides = useQhProjectGuides();
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const enabled = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (cfg) => cfg?.qhGuideReview === true,
  );
  const permitted = enabled && allowed && canWrite && operate;
  const request = useAtomCommand(qhGuideReview, { reportFailure: false });
  const [review, setReview] = useState<QhGuideReview | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(idea.text);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const [count, reload] = useState(0);
  const { projectId } = idea;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- verify the project's current guide and revision before making an offer.
  useEffect(() => {
    if (!permitted) return;
    const controller = new AbortController();
    const input = { threadId, projectId, text: idea.text };
    void request({ environmentId, input }, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result._tag === "Success" && result.value.status === "exists") {
        dismissQhRule({ environmentId, threadId }, idea);
        return;
      }
      if (result._tag === "Success" && result.value.status === "preview") setReview(result.value);
      else if (count > 0) setError(gt`Could not safely reopen this guide.`);
    });
    return () => controller.abort();
  }, [environmentId, threadId, permitted, idea, projectId, count, request, gt]);
  if (!permitted || (!review && !error)) return null;
  const dismiss = () => {
    if (!locked.current) dismissQhRule(thread, idea);
  };
  const confirm = async () => {
    if (!review || !text.trim() || locked.current) return;
    locked.current = true;
    setSaving(true);
    try {
      const input = { threadId, projectId, text: text.trim(), expectedRevision: review.revision };
      const result = await request({ environmentId, input });
      if (
        result._tag === "Success" &&
        (result.value.status === "saved" || result.value.status === "exists")
      ) {
        const folder = result.value.path.slice(0, -("项目.md".length + 1));
        for (const allow of [true, false])
          appAtomRegistry.refresh(getProjectFileQueryAtom(environmentId, folder, "项目.md", allow));
        toastManager.add({
          type: "success",
          title: result.value.status === "saved" ? gt`Added to 项目.md` : gt`Already in 项目.md`,
        });
        dismissQhRule(thread, idea);
        return;
      }
      if (result._tag === "Success" && result.value.status === "changed") {
        setReview(null);
        setError(gt`The guide changed. Review the latest version before appending.`);
      } else setError(gt`Could not safely append. Check this project and the proposed text.`);
    } finally {
      locked.current = false;
      setSaving(false);
    }
  };
  return (
    <section
      data-qh-guide-prompt=""
      className="mb-2 grid min-w-0 gap-2 rounded-xl border border-border bg-background px-3 py-2.5 text-sm shadow-sm"
      aria-label={gt`Project preference`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <BookMarkedIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <div role="status" className="min-w-0 flex-1">
          <span className="block font-medium">{gt`Add this preference to 项目.md?`}</span>
          {!editing && (
            <span className="line-clamp-1 text-xs text-muted-foreground">{idea.text}</span>
          )}
        </div>
        {!editing && (
          <Button
            variant="outline"
            type="button"
            size="sm"
            onClick={() => setEditing(true)}
          >{gt`Review`}</Button>
        )}
        <Button
          disabled={saving}
          className="shrink-0"
          size="icon-xs"
          variant="ghost"
          type="button"
          aria-label={gt`Dismiss suggestion`}
          onClick={dismiss}
        >
          <XIcon aria-hidden className="size-3.5" />
        </Button>
      </div>
      {editing && (
        <>
          <div className="max-h-56 space-y-2 overflow-auto text-xs">
            <p className="select-text wrap-anywhere text-muted-foreground">
              {title}
              {review && <> · {review.path}</>}
            </p>
            {review?.exists && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  guides.openProjectGuides([
                    { environmentId, workspaceRoot: review.path.slice(0, -("项目.md".length + 1)) },
                  ])
                }
              >{gt`View 项目.md`}</Button>
            )}
            {guides.dialog}
            {review && (
              <p className="leading-relaxed">
                {review.exists
                  ? gt`Only the line below will be appended. Existing text stays as it is.`
                  : gt`This creates a new 项目.md containing the line below.`}
              </p>
            )}
            <textarea
              data-qh-guide-text=""
              className="block min-h-16 w-full resize-y rounded-lg border bg-background px-2 py-1.5 text-sm leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
              disabled={saving}
              rows={2}
              aria-label={gt`Proposed preference`}
              maxLength={320}
              value={text}
              onChange={(e) => setText(e.target.value.replace(/[\r\n]+/g, " "))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape" && !e.nativeEvent.isComposing && !saving) setEditing(false);
              }}
            />
            {error && (
              <p role="alert" className="text-warning-foreground">
                {error}
              </p>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={dismiss}
            >{gt`Skip this one`}</Button>
            {review ? (
              <Button
                type="button"
                size="sm"
                data-qh-guide-apply=""
                disabled={saving || !text.trim()}
                onClick={() => void confirm()}
              >
                {review.exists ? gt`Append to 项目.md` : gt`Create 项目.md`}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setError(null);
                  reload((n) => n + 1);
                }}
              >{gt`Review again`}</Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
