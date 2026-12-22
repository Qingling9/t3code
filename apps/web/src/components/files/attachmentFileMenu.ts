import { msg, type M } from "gt-react";
import type { MouseEvent } from "react";
import type { ChatFileAttachment } from "../../types";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { supportsDocumentCopies } from "./useFileDownload";
import { toastManager } from "../ui/toast";

export type AttachmentOpener = (
  file: ChatFileAttachment,
  action?: "open" | "sidebar" | "reveal",
) => void;

export function attachmentFileMenu(
  event: MouseEvent,
  m: M,
  actions: {
    sidebar: () => void;
    reveal: () => void;
    download?: () => void;
    localOriginal?: boolean;
    previewOnly?: boolean;
  },
) {
  const api = readLocalApi();
  if (!api || !supportsDocumentCopies()) return;
  event.preventDefault();
  event.stopPropagation();
  void api.contextMenu
    .show(
      [
        {
          id: "sidebar",
          label: actions.previewOnly ? m(msg("Open preview")) : m(msg("Open in sidebar")),
        },
        {
          id: "reveal",
          label: actions.localOriginal
            ? m(msg("Show in File Explorer"))
            : m(msg("Show a copy in File Explorer")),
          icon: "folder-tree",
        },
        ...(actions.download
          ? [{ id: "download", label: m(msg({ context: "verb, saves a file" })`Download`) }]
          : []),
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    )
    .then((picked) => {
      if (picked === "sidebar") actions.sidebar();
      if (picked === "reveal") actions.reveal();
      if (picked === "download") actions.download?.();
    })
    .catch(() => toastManager.add({ type: "error", title: m(msg("Unable to open file")) }));
}

export function sentAttachmentMenu(
  m: M,
  ctx: { onFileOpen: AttachmentOpener; onFileDownload: (file: ChatFileAttachment) => void },
  file: ChatFileAttachment,
) {
  if (file.downloadable === false) return undefined;
  return (event: MouseEvent) =>
    attachmentFileMenu(event, m, {
      sidebar: () => ctx.onFileOpen(file, "sidebar"),
      reveal: () => ctx.onFileOpen(file, "reveal"),
      download: () => ctx.onFileDownload(file),
    });
}
