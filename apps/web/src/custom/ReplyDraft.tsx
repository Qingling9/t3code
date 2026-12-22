import { useGT } from "gt-react";
import { useRef, useState, type ComponentProps } from "react";
import {
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap,
} from "../components/ComposerPromptEditorTiptap";

type DraftEditorProps = Pick<
  ComponentProps<typeof ComposerPromptEditorTiptap>,
  "value" | "contextRecords" | "skills" | "richTextEnabled" | "buildContextClipboardFragment"
> & {
  draftKey: string;
  onDraftChange: (value: string) => void;
  attachmentCount: number;
};

/** The regular message stays editable outside the answer form, with a separate undo history. */
export function ReplyDraft({
  draftKey,
  value,
  onDraftChange,
  attachmentCount,
  ...editorProps
}: DraftEditorProps) {
  const gt = useGT();
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const [cursor, setCursor] = useState(value.length);
  return (
    <section
      data-qh-retained-draft
      aria-label={gt`Message draft`}
      className="mx-auto mt-2 w-full min-w-0 max-w-(--chat-content-max-width) rounded-2xl border border-border bg-card px-3.5 py-2 text-sm shadow-xs focus-within:border-primary/60"
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium">{gt`Message draft`}</span>
        <span>{gt`Not sent with your answer`}</span>
      </div>
      <ComposerPromptEditorTiptap
        {...editorProps}
        draftKey={draftKey}
        retainedDraft
        editorRef={editorRef}
        value={value}
        cursor={Math.min(cursor, value.length)}
        disabled={false}
        className="max-h-[min(15dvh,7.5rem)] min-h-[calc(1lh+0.5rem)]"
        ariaLabel={gt`Message draft`}
        placeholder={gt`Keep writing your message here…`}
        onChange={(text, nextCursor, _expanded, _adjacent, _contexts, textChanged) => {
          setCursor(nextCursor);
          if (textChanged) onDraftChange(text);
        }}
        onPaste={(_event, readClipboard) => {
          readClipboard(true);
        }}
      />
      {attachmentCount > 0 && (
        <div className="mt-1 text-xs text-muted-foreground">
          {gt`Attachments kept in this draft: ${{ count: attachmentCount }}`}
        </div>
      )}
    </section>
  );
}
