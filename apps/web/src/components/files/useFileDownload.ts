import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, msg, part, plural, useGT, useMessages } from "gt-react";

import { readHostEnvironmentId } from "~/state/primaryEnvironment";

import { downloadMedia } from "../media/mediaContent";
import { toastManager } from "../ui/toast";
import { useFileUrl } from "./useFileUrl";

export function supportsDocumentCopies() {
  return typeof window !== "undefined" && !!window.desktopBridge?.presentDocumentCopy;
}

/** Only pass environment-issued asset URLs. Remote filesystem paths are never local paths. */
export async function presentAssetCopy(url: string, name: string, action: "open" | "reveal") {
  const desktop = window.desktopBridge;
  const m = await getMessages();
  if (!desktop?.presentDocumentCopy) throw new Error(m(msg("Unable to open file")));
  // The desktop reader has an enforced size limit, including for unknown lengths.
  const file = await desktop.readMedia(url);
  if (file?.status !== 200) {
    throw new Error(
      file?.status === 413
        ? m(msg("This file is too large for a temporary copy. Use Download instead."))
        : m(msg("The file could not be loaded. Try again.")),
    );
  }
  await presentDocumentBytes(name, file.data, action);
}

export async function presentDocumentBytes(
  name: string,
  data: Uint8Array,
  action: "open" | "reveal",
) {
  const desktop = window.desktopBridge;
  const m = await getMessages();
  const result = await desktop?.presentDocumentCopy?.({ name, data, action });
  if (!result || result === "failed") throw new Error(m(msg("Unable to open file")));
  toastManager.add({
    type: "info",
    title:
      result === "opened" ? m(msg("Opened a temporary copy")) : m(msg("Showing a temporary copy")),
    description: m(msg("Changes to this copy do not affect the original file.")),
  });
}

export function useFileDownload(environmentId: EnvironmentId | null) {
  const m = useMessages();
  const gt = useGT();
  const fileUrl = useFileUrl(environmentId);
  if (fileUrl === null) return null;
  return (
    cwd: string,
    filePath: string | Promise<string> | readonly string[],
    action: "download" | "open" | "reveal" = "download",
  ) => {
    const files = [filePath].flat();
    const count = files.length;
    const failed: string[] = [];
    let progressToast: string | undefined;
    const showProgress = () => {
      progressToast = toastManager.add({
        type: "loading",
        title:
          count > 1
            ? gt`${plural({ count }, { one: part`Downloading ${{ count }} file…`, other: part`Downloading ${{ count }} files…` })}`
            : m(msg("Downloading file…")),
      });
    };
    // A file on this computer is usually done before a toast could be read.
    const isLocal = environmentId !== null && environmentId === readHostEnvironmentId();
    const timer = isLocal ? setTimeout(showProgress, 300) : undefined;
    if (!isLocal) showProgress();
    return (async () => {
      let error: unknown;
      for (const [index, file] of files.entries()) {
        // Browsers drop downloads that start back to back.
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, 100));
        const path = await file;
        const name = path.split(/[\\/]/).at(-1) || path;
        try {
          const url = await fileUrl(cwd, path);
          if (action === "download") await downloadMedia(url, name);
          else await presentAssetCopy(url, name, action);
        } catch (cause) {
          if (failed.length === 0) error = cause;
          failed.push(name);
        }
      }
      if (failed.length > 0) throw error;
      if (progressToast !== undefined) toastManager.close(progressToast);
    })()
      .finally(() => clearTimeout(timer))
      .catch((cause: unknown) =>
        toastManager.add({
          id: progressToast,
          type: "error",
          title:
            count > 1
              ? gt`Could not download ${{ name: failed.slice(0, 3).join(", ") + (failed.length > 3 ? "…" : "") }}`
              : action === "download"
                ? gt`Could not download file`
                : gt`Unable to open file`,
          description: thrownErrorMessage(cause, m) ?? gt`Please try again.`,
        }),
      );
  };
}
