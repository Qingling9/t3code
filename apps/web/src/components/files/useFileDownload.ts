import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope, type EnvironmentId } from "@t3tools/contracts";
import { getMessages, msg, useMessages, useGT } from "gt-react";

import { resolveAssetUrl } from "~/assets/assetUrls";

import { assetEnvironment } from "~/state/assets";
import { readPreparedConnection, useEnvironmentScope } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import { downloadMedia } from "../media/mediaContent";
import { toastManager } from "../ui/toast";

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
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  if (!canReadFiles || environmentId === null) return null;
  return (
    cwd: string,
    filePath: string | Promise<string>,
    action: "download" | "open" | "reveal" = "download",
  ) =>
    void (async () => {
      const path = await filePath;
      const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
      if (!httpBaseUrl) throw new Error(gt`Reconnect to the environment and try again.`);
      const result = await createUrl({
        environmentId,
        input: { resource: { _tag: "draft-workspace-file", cwd, path, disposition: "attachment" } },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (!url) throw new Error(gt`The file could not be loaded. Try again.`);
      const name = path.split(/[\\/]/).at(-1) || path;
      if (action === "download") await downloadMedia(url, name);
      else await presentAssetCopy(url, name, action);
    })().catch((cause: unknown) =>
      toastManager.add({
        type: "error",
        title: action === "download" ? gt`Could not download file` : gt`Unable to open file`,
        description: thrownErrorMessage(cause, m) ?? gt`Please try again.`,
      }),
    );
}
