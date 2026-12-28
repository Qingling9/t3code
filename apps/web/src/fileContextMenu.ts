import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { buildRemoteOpenUrl, EDITORS, type EditorId } from "@t3tools/contracts/editor";
import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts/ipc";

import { contextMenuSourceOf } from "./contextMenuSource";
import { canOpenDocumentByDefault } from "@t3tools/shared/fileLinks";
import { supportsDocumentCopies, useFileDownload } from "./components/files/useFileDownload";
import { joinDiffFilePath, resolveDiffPathForWorkspace } from "./diffFileActions";
import {
  revealInFileExplorerLabelForKind,
  revealInFileExplorerLabelForOs,
} from "~/components/preview/fileExplorerLabel";
import { useFileCopy } from "./components/files/useFileCopy";
import { useEditorMenuIcons } from "./editorMenuIcons";
import { readLocalApi } from "./localApi";
import {
  openRemoteEditorUrl,
  useRemoteCapableEditors,
  useRemoteOpenResolution,
} from "./remoteOpen";
import { serverEnvironment } from "./state/server";
import { useEnvironmentScope } from "./state/session";
import { shellEnvironment } from "./state/shell";
import { useAtomCommand } from "./state/use-atom-command";
import { toastManager } from "./components/ui/toast";
import { useAtomValue } from "@effect/atom-react";
import { msg, useMessages } from "gt-react";
import type { MouseEvent as ReactMouseEvent } from "react";

import type { MessageResolver } from "./i18n/messages";

export type FileContextMenuAction =
  | "open-copy"
  | "reveal-copy"
  | "reveal-in-folder"
  | "open"
  /** Submenu parent; never the activated id. */
  | "open-with"
  | `editor:${EditorId}`;

export interface FileContextMenuTarget {
  readonly environmentId: EnvironmentId | null;
  /** Repo- or workspace-relative file path, as shown in diffs. */
  readonly filePath: string;
  readonly workspaceRoot: string | undefined;
  readonly repositoryRoot?: string | undefined;
  readonly isDirectory?: boolean;
}

function resolveFileContextMenuAbsolutePath(target: FileContextMenuTarget): string | null {
  const workspaceFilePath = resolveDiffPathForWorkspace({
    filePath: target.filePath,
    workspaceRoot: target.workspaceRoot,
    repositoryRoot: target.repositoryRoot,
  });
  if (workspaceFilePath === null) return null;
  if (target.workspaceRoot === undefined) {
    return workspaceFilePath.startsWith("/") || /^[a-zA-Z]:/.test(workspaceFilePath)
      ? workspaceFilePath
      : null;
  }
  return joinDiffFilePath(target.workspaceRoot, workspaceFilePath);
}

const EDITOR_LABEL_BY_ID = new Map(EDITORS.map((editor) => [editor.id, editor.label]));

export interface FileContextMenuCapabilities {
  readonly revealLabel: string | undefined;
  readonly canOpenDefault: boolean;
  readonly editorIds: ReadonlyArray<EditorId>;
}

function buildFileContextMenuItems(input: {
  readonly hasAbsolutePath: boolean;
  readonly capabilities: FileContextMenuCapabilities;
  readonly editorIcons: ReadonlyMap<EditorId, string>;
  readonly resolve: MessageResolver;
}): readonly ContextMenuItem<FileContextMenuAction>[] {
  if (!input.hasAbsolutePath) return [];
  const items: ContextMenuItem<FileContextMenuAction>[] = [];
  if (input.capabilities.canOpenDefault) {
    items.push({
      id: "open",
      label: input.resolve(msg({ context: "verb, opens a file" })`Open`),
      icon: "pencil",
    });
  }
  if (input.capabilities.revealLabel !== undefined) {
    items.push({
      id: "reveal-in-folder",
      label: input.capabilities.revealLabel,
      icon: "folder-tree",
    });
  }
  const editorIds = input.capabilities.editorIds.filter((id) => id !== "file-manager");
  if (editorIds.length > 0) {
    items.push({
      id: "open-with",
      label: input.resolve(msg("Open with")),
      children: editorIds.map((editorId) => {
        const iconImage = input.editorIcons.get(editorId);
        return {
          id: `editor:${editorId}` as FileContextMenuAction,
          label: EDITOR_LABEL_BY_ID.get(editorId) ?? editorId,
          ...(iconImage === undefined ? {} : { iconImage }),
        };
      }),
    });
  }
  return items;
}

export function useFileContextMenu(
  environmentId: EnvironmentId | null,
  download: ReturnType<typeof useFileDownload> = null,
) {
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const configAtom = serverEnvironment.configValueAtom(environmentId);
  const resolve = useMessages();

  const remoteOpen = useRemoteOpenResolution(environmentId);
  const remoteCapableEditors = useRemoteCapableEditors();
  const mode = environmentId !== null && remoteOpen.isResolved ? remoteOpen.state.mode : null;
  // Shell actions run on the server host, which is the viewer's machine only in local-exec.
  const canOperateHost = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const isLocalExec = mode === "local-exec" && canOperateHost;
  const remoteHost = remoteOpen.state.mode === "remote-links" ? remoteOpen.state.host : null;

  const localEditors = useAtomValue(configAtom, (config) => config?.availableEditors);
  const availableEditors = isLocalExec
    ? (localEditors ?? [])
    : mode === "remote-links"
      ? remoteCapableEditors
      : [];
  // WSL can reveal in Windows Explorer despite reporting Linux; use server wording.
  const revealLabel = useAtomValue(configAtom, (config) =>
    isLocalExec &&
    config?.shellRevealInFileManager === true &&
    config.availableEditors.includes("file-manager")
      ? config.shellRevealInFileManagerKind === undefined
        ? revealInFileExplorerLabelForOs(config.environment.platform.os, resolve)
        : revealInFileExplorerLabelForKind(config.shellRevealInFileManagerKind, resolve)
      : undefined,
  );
  const capabilities: FileContextMenuCapabilities = {
    revealLabel,
    canOpenDefault: isLocalExec && availableEditors.includes("file-manager"),
    editorIds: availableEditors,
  };
  const editorIcons = useEditorMenuIcons(availableEditors);
  const canPresentCopy = (target: FileContextMenuTarget) =>
    mode !== null &&
    mode !== "local-exec" &&
    download !== null &&
    !!target.workspaceRoot &&
    !target.isDirectory &&
    target.environmentId === environmentId;
  const canOpenDefault = (target: FileContextMenuTarget) => {
    const path = resolveFileContextMenuAbsolutePath(target);
    return (
      path !== null &&
      target.environmentId === environmentId &&
      (canPresentCopy(target) ||
        (capabilities.canOpenDefault &&
          (target.isDirectory ||
            canOpenDocumentByDefault(path) ||
            capabilities.revealLabel !== undefined)))
    );
  };
  const buildItems = (
    target: FileContextMenuTarget,
  ): readonly ContextMenuItem<FileContextMenuAction>[] => {
    const path = resolveFileContextMenuAbsolutePath(target);
    if (!path || target.environmentId !== environmentId) return [];
    const items = buildFileContextMenuItems({
      hasAbsolutePath: true,
      capabilities:
        target.isDirectory || canOpenDocumentByDefault(path)
          ? capabilities
          : { ...capabilities, canOpenDefault: false },
      editorIcons,
      resolve,
    });
    if (!canPresentCopy(target)) return items;
    return [
      ...(canOpenDocumentByDefault(path)
        ? [{ id: "open-copy" as const, label: resolve(msg("Open a local copy")) }]
        : []),
      {
        id: "reveal-copy",
        label: resolve(msg("Show a copy in File Explorer")),
        icon: "folder-tree",
      },
      ...items,
    ];
  };

  const editorFailureTitle = (editor: EditorId) =>
    resolve(msg`Could not open in ${{ editor: EDITOR_LABEL_BY_ID.get(editor) ?? editor }}`);

  const copyFile = useFileCopy(environmentId);

  const activate = async (
    action: FileContextMenuAction,
    target: FileContextMenuTarget,
  ): Promise<void> => {
    const absolutePath = resolveFileContextMenuAbsolutePath(target);
    if (absolutePath === null || environmentId === null || target.environmentId !== environmentId)
      return;
    if (action === "open-copy" || action === "reveal-copy") {
      if (
        canPresentCopy(target) &&
        target.workspaceRoot &&
        (action === "reveal-copy" || canOpenDocumentByDefault(absolutePath))
      ) {
        download?.(target.workspaceRoot, absolutePath, action === "open-copy" ? "open" : "reveal");
      }
      return;
    }

    const reveal = action === "reveal-in-folder";
    const editor =
      action === "open" || reveal
        ? ("file-manager" as const)
        : (action.slice("editor:".length) as EditorId);
    if (
      action === "open" &&
      (!capabilities.canOpenDefault ||
        (!target.isDirectory && !canOpenDocumentByDefault(absolutePath)))
    )
      return;
    if (reveal && capabilities.revealLabel === undefined) return;
    if (action !== "open" && !reveal && !capabilities.editorIds.includes(editor)) return;

    if (remoteHost !== null) {
      const url = buildRemoteOpenUrl({
        editor,
        ...remoteHost,
        absolutePath,
        isFile: target.isDirectory !== true,
      });
      if (url !== undefined && (await openRemoteEditorUrl(url))) return;
      toastManager.add({
        type: "error",
        title: editorFailureTitle(editor),
        description: absolutePath,
      });
      return;
    }

    const result = await openInEditor({
      environmentId,
      input: { cwd: absolutePath, editor, position: {}, ...(reveal ? { reveal: true } : {}) },
    });
    if (result._tag !== "Failure") return;
    toastManager.add({
      type: "error",
      title:
        action === "open"
          ? resolve(msg("Could not open file"))
          : reveal
            ? resolve(msg("Unable to reveal file"))
            : editorFailureTitle(editor),
      description: absolutePath,
    });
  };

  const openDefault = (target: FileContextMenuTarget): boolean => {
    const path = resolveFileContextMenuAbsolutePath(target);
    if (!path || !canOpenDefault(target)) return false;
    const open = target.isDirectory || canOpenDocumentByDefault(path);
    const action = canPresentCopy(target)
      ? open
        ? "open-copy"
        : "reveal-copy"
      : open
        ? "open"
        : "reveal-in-folder";
    void activate(action, target);
    return true;
  };

  const show = async (
    target: FileContextMenuTarget,
    position?: { x: number; y: number },
    source?: ContextMenuSource,
    onSidebar?: (() => void) | undefined,
  ): Promise<void> => {
    if (target.environmentId !== environmentId) return;
    const api = readLocalApi();
    const absolutePath = resolveFileContextMenuAbsolutePath(target);
    const canCopyToClipboard =
      copyFile !== null && absolutePath !== null && target.isDirectory !== true;
    const menu = [
      ...(onSidebar
        ? [{ id: "open-in-sidebar" as const, label: resolve(msg("Open in sidebar")) }]
        : []),
      ...buildItems(target),
      ...(canCopyToClipboard
        ? [{ id: "copy-file" as const, label: resolve(msg("Copy file")) }]
        : []),
    ];
    if (menu.length === 0 || api === undefined) return;
    const clicked = await api.contextMenu.show(menu, position, source);
    if (clicked === null) return;
    if (clicked === "open-in-sidebar") return onSidebar?.();
    if (clicked === "copy-file") {
      if (canCopyToClipboard) copyFile(target.workspaceRoot ?? absolutePath, absolutePath);
      return;
    }
    await activate(clicked, target);
  };

  return {
    buildItems,
    canOpenDefault,
    openDefault,
    capabilities,
    activate,
    show,
  };
}

export function useFileContextMenuHandler(environmentId: EnvironmentId | null) {
  const download = useFileDownload(environmentId);
  const contextMenu = useFileContextMenu(environmentId, supportsDocumentCopies() ? download : null);
  const onFileContextMenu = (
    target: FileContextMenuTarget,
    event?: Pick<MouseEvent, "type" | "button" | "detail" | "clientX" | "clientY">,
    onSidebar?: () => void,
  ) => {
    void contextMenu.show(
      target,
      event ? { x: event.clientX, y: event.clientY } : undefined,
      event ? contextMenuSourceOf(event) : undefined,
      onSidebar,
    );
  };
  return { onFileContextMenu, openDefault: contextMenu.openDefault };
}

export function useWorkspaceFileActions(
  environmentId: EnvironmentId | null,
  workspaceRoot: string | undefined,
) {
  const { openDefault, onFileContextMenu } = useFileContextMenuHandler(environmentId);
  const target = (filePath: string) => ({ environmentId, filePath, workspaceRoot });
  return {
    open(filePath: string, fallback: () => void) {
      if (!openDefault(target(filePath))) fallback();
    },
    menu(event: ReactMouseEvent, filePath: string, onSidebar: () => void) {
      event.preventDefault();
      event.stopPropagation();
      onFileContextMenu(target(filePath), event, onSidebar);
    },
  };
}
