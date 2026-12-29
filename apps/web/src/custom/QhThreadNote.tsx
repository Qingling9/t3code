import { useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { Maximize2Icon, Minimize2Icon, StickyNoteIcon } from "lucide-react";
import { useRef, useSyncExternalStore } from "react";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { qhNotePending, readQhNote, subscribeQhNotes, writeQhNote } from "./qhThreadNotes";

export function QhThreadNote({
  noteKey,
  compact,
  inline = false,
}: {
  noteKey: string;
  compact?: boolean;
  inline?: boolean;
}) {
  const gt = useGT();
  const value = useSyncExternalStore(subscribeQhNotes, () => readQhNote(noteKey));
  const pending = useSyncExternalStore(subscribeQhNotes, () => qhNotePending(noteKey));
  const preview = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const title = gt`Thread note`;
  const hint = gt`Things left to do…`;
  const storage = pending
    ? gt`Storage unavailable. Copy your note before closing QH.`
    : gt`Saved on this device. Never sent to the model.`;

  return (
    <Popover
      key={noteKey}
      onOpenChange={(open) => {
        // Show the beginning again only when closing, never while typing or composing.
        if (!open && preview.current) preview.current.scrollTop = 0;
      }}
    >
      {inline ? (
        <div data-qh-inline-note="">
          <PopoverTrigger
            type="button"
            data-qh-note="inline"
            aria-label={title}
            className="flex w-full cursor-pointer items-center"
          >
            <StickyNoteIcon aria-hidden="true" className="me-1.5 size-3.5" />
            {gt`Notepad`}
            <Maximize2Icon aria-hidden="true" className="ms-auto size-3.5" />
          </PopoverTrigger>
          <div data-qh-note-paper="">
            <textarea
              ref={preview}
              data-qh-inline-note-text=""
              value={value}
              aria-label={title}
              placeholder={hint}
              aria-description={storage}
              rows={4}
              onChange={(event) => writeQhNote(noteKey, event.currentTarget.value)}
              onBlur={(event) => {
                event.currentTarget.scrollTop = 0;
              }}
              onKeyDown={(event) => event.stopPropagation()}
              onPaste={(event) => event.stopPropagation()}
              onDrop={(event) => event.stopPropagation()}
            />
          </div>
          {pending && (
            <span className="px-2 pb-1 text-xs text-destructive" role="status">
              {storage}
            </span>
          )}
        </div>
      ) : (
        <PopoverTrigger
          type="button"
          data-qh-note={value.trim() ? "filled" : "empty"}
          title={title}
          aria-label={title}
          render={
            <Button
              variant="ghost"
              size={compact ? "icon-sm" : "sm"}
              className="relative shrink-0"
            />
          }
        >
          <StickyNoteIcon className="size-4" />
          {!compact && gt`Notepad`}
        </PopoverTrigger>
      )}
      <PopoverPopup
        side={compact ? "top" : "left"}
        align="end"
        width={inline ? "auto" : "md"}
        className={inline ? "w-[min(32rem,86vw)]" : "max-w-[90vw]"}
        initialFocus={editor}
      >
        <div
          className="grid min-w-0 gap-2"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) event.stopPropagation();
          }}
          onPaste={(event) => event.stopPropagation()}
          onDrop={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">{title}</span>
            <PopoverClose
              type="button"
              aria-label={gt`Collapse`}
              data-qh-note-shrink=""
              render={<Button variant="ghost" size="icon-sm" />}
            >
              <Minimize2Icon aria-hidden="true" className="size-4" />
            </PopoverClose>
          </div>
          <textarea
            ref={editor}
            data-qh-note-text=""
            aria-label={title}
            value={value}
            placeholder={hint}
            className="min-h-28 max-h-[55dvh] resize-y rounded-xl border border-border bg-muted/40 p-3 text-sm leading-relaxed text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            rows={inline ? 12 : 6}
            onFocus={(event) => {
              const input = event.currentTarget;
              if (input.selectionStart !== 0 || input.selectionEnd !== 0 || !value) return;
              // Continue from the inline editor when possible, otherwise append.
              const small = preview.current;
              const start = small?.selectionStart ?? value.length;
              const end = small?.selectionEnd ?? value.length;
              input.setSelectionRange(start, end);
              if (end === value.length) input.scrollTop = input.scrollHeight;
            }}
            onChange={(event) => writeQhNote(noteKey, event.currentTarget.value)}
          />
          <span
            className={pending ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            role="status"
          >
            {storage}
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
