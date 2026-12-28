import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render, stubGlobal } from "../../../test/render";
import type { ComposerFileAttachment } from "../../composerDraftStore";
import { DraftId } from "../../composerDraftStore";
import { ComposerAttachmentFileList } from "./ComposerAttachmentStrip";

it("opens a draft copy with its exact bytes and leaves the unsent file in the message", async () => {
  const show = vi.fn(async () => "opened" as const);
  using _bridge = stubGlobal("desktopBridge", {
    presentDocumentCopy: show,
    getPathForFile: () => "",
  });
  const file = new File(["text"], "小结.txt", { type: "text/plain" });
  const onPreviewFile = vi.fn();
  const onRemoveFile = vi.fn();
  await using screen = await render(
    <ComposerAttachmentFileList
      files={[
        {
          type: "file",
          id: "draft-copy",
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          file,
        },
      ]}
      resolvedTheme="light"
      supportsAttachmentUploads={false}
      maxFileAttachmentBytes={null}
      fileStagingLimit={null}
      environmentId={EnvironmentId.make("environment")}
      attachmentDraftTarget={DraftId.make("draft")}
      canOperateThread
      onPreviewFile={onPreviewFile}
      onRemoveFile={onRemoveFile}
    />,
  );
  await screen.getByText(file.name, { exact: true }).click();
  await vi.waitFor(() =>
    expect(show).toHaveBeenCalledExactlyOnceWith({
      name: file.name,
      action: "open",
      data: new TextEncoder().encode("text"),
    }),
  );
  expect(onRemoveFile).not.toHaveBeenCalled();
  expect(onPreviewFile).not.toHaveBeenCalled();
  await expect.element(screen.getByText(file.name, { exact: true })).toBeVisible();
});

it("lays a right-to-left attached file name out right to left", async () => {
  const name = "تقرير المبيعات للربع الأول من السنة المالية الحالية.pdf";
  const file = {
    type: "file",
    id: "file-1",
    name,
    mimeType: "application/pdf",
    sizeBytes: 5,
    file: new File(["%PDF-"], name, { type: "application/pdf" }),
  } satisfies ComposerFileAttachment;
  await using screen = await render(
    <ComposerAttachmentFileList
      files={[file]}
      resolvedTheme="light"
      supportsAttachmentUploads={false}
      maxFileAttachmentBytes={null}
      fileStagingLimit={null}
      environmentId={EnvironmentId.make("environment")}
      attachmentDraftTarget={DraftId.make("draft")}
      canOperateThread
      onPreviewFile={() => {}}
      onRemoveFile={() => {}}
    />,
  );
  await expect.element(screen.getByText(name, { exact: true })).toHaveAttribute("dir", "rtl");
});
