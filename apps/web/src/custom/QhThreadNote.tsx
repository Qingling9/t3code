import { useGT } from "gt-react";
import { Button } from "../components/ui/button";
import { StickyNoteIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { qhNotePending, readQhNote, subscribeQhNotes, writeQhNote } from "./qhThreadNotes";

export function QhThreadNote({ noteKey, compact }: { noteKey: string; compact?: boolean }) {
  const gt = useGT();
  const value = useSyncExternalStore(subscribeQhNotes, () => readQhNote(noteKey));
  const pending = useSyncExternalStore(subscribeQhNotes, () => qhNotePending(noteKey));
  const title = gt`Thread note`;
  return (
    <Popover key={noteKey}>
      <PopoverTrigger
        type="button"
        data-qh-note={value.trim() ? "filled" : "empty"}
        title={title}
        aria-label={title}
        render={
          <Button variant="ghost" size={compact ? "icon-sm" : "sm"} className="relative shrink-0" />
        }
      >
        <StickyNoteIcon className="size-4" />
        {!compact && gt`Notepad`}
      </PopoverTrigger>
      <PopoverPopup side={compact ? "top" : "left"} align="end" width="md" className="max-w-[90vw]">
        <div
          className="grid gap-2"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) event.stopPropagation();
          }}
        >
          <span className="text-sm font-semibold">{title}</span>
          <textarea
            data-qh-note-text=""
            aria-label={title}
            value={value}
            placeholder={gt`Things left to do…`}
            className="min-h-28 resize-y rounded-xl border border-border bg-muted/40 p-3 text-sm leading-relaxed text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            rows={6}
            onChange={(event) => writeQhNote(noteKey, event.currentTarget.value)}
          />
          <span
            className={pending ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            role="status"
          >
            {pending
              ? gt`Storage unavailable. Copy your note before closing QH.`
              : gt`Saved on this device. Never sent to the model.`}
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
