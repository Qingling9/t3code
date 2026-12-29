import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";

const marker = "【临时】";
type Titled = Pick<OrchestrationV2ThreadShell, "title" | "qhTemporarySince">;

// Stock T3 shows shell titles on its phone lists and Archive, but does not render custom tags.
// Keep the label out of persistence, provider context, title generation and retention decisions.
export function qhDisplayTitleText(title: string, temporary: boolean): string {
  return temporary && !title.startsWith(marker) ? marker + title : title;
}

export function qhTitleForDisplay<T extends Titled>(thread: T): T {
  const title = qhDisplayTitleText(thread.title, thread.qhTemporarySince != null);
  return title === thread.title ? thread : { ...thread, title };
}

export function qhTitleFromEditor(thread: Titled, title: string): string {
  if (
    thread.qhTemporarySince == null ||
    thread.title.startsWith(marker) ||
    !title.startsWith(marker)
  ) {
    return title;
  }
  return title.slice(marker.length).trim() || thread.title;
}
