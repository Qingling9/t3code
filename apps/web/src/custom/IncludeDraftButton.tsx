import { stripInlineContextReferences } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { useGT } from "gt-react";
import { CopyPlusIcon } from "lucide-react";

/** A deliberate copy. Never forward a hidden context reference, attachment or quoted reply. */
function replyDraftText(prompt: string) {
  const text = stripInlineContextReferences(prompt);
  return text.trim() ? text : "";
}

export function appendDraftToReply(answer: string, draft: string) {
  const copy = replyDraftText(draft);
  if (!copy) return answer;
  return answer.length === 0 || answer.endsWith("\n") ? answer + copy : answer + "\n" + copy;
}

export function IncludeDraftButton({
  prompt,
  disabled,
  onInclude,
}: {
  prompt: string;
  disabled: boolean;
  onInclude: () => void;
}) {
  const gt = useGT();
  if (!replyDraftText(prompt)) return null;
  return (
    <button
      type="button"
      aria-description={gt`Copy draft text into this answer. Keep the original draft and attachments.`}
      disabled={disabled}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
      onClick={onInclude}
    >
      <CopyPlusIcon aria-hidden className="size-3.5" />
      {gt`Include draft`}
    </button>
  );
}
