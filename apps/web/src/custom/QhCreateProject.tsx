import {
  getAddProjectInitialQuery,
  getNewProjectPathPreview,
} from "@t3tools/client-runtime/operations/projects";
import {
  getFilesystemBrowsePath,
  filterFilesystemBrowseEntries,
} from "@t3tools/client-runtime/state/filesystem";
import {
  ensureBrowseDirectoryPath,
  inferProjectTitleFromPath,
  isExplicitRelativeProjectPath,
} from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react";
import {
  ArrowUpIcon,
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { filesystemEnvironment, useFilesystemReadAccess } from "../state/filesystem";

interface Host {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly platform: string;
  readonly basePath: string | null;
  readonly root: string | null;
}

// Kept in the existing command dialog. Even on Windows the folder tree is read
// from the selected machine, with no top-level native folder picker or new window.
export function QhCreateProject({
  hosts,
  preferred,
  submit,
  more,
  close,
}: {
  readonly hosts: readonly Host[];
  readonly preferred: EnvironmentId | null;
  readonly submit: (host: Host, name: string, folder: string | null) => Promise<void>;
  readonly more: () => void;
  readonly close: () => void;
}) {
  const gt = useGT();
  const [hostId, setHostId] = useState(preferred);
  const host =
    hosts.find((h) => h.environmentId === hostId) ?? (hostId === null ? hosts[0] : undefined);
  const canCreate = useEnvironmentScope(host?.environmentId ?? null, AuthOrchestrationOperateScope);
  const [name, setName] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const title = name.trim();
  const valid = Boolean(
    host && (host.root || source) && title && canCreate && !pending && !browsing,
  );
  const directory =
    source ?? (host?.root && title ? getNewProjectPathPreview(host.root, title) : null);
  const perform = async () => {
    if (!host || !valid || lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await submit(host, title, source);
    } finally {
      setPending(false);
      lock.current = false;
    }
  };
  const changeHost = (target: EnvironmentId) => {
    if (target === host?.environmentId) return;
    setHostId(target);
    setSource(null);
    setBrowsing(false);
  };
  return (
    <form
      data-qh-project-create=""
      className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6"
      onSubmit={(event) => {
        event.preventDefault();
        void perform();
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-lg">{gt`Create project`}</h2>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={gt`Close`}
          onClick={close}
          disabled={pending}
        >
          <XIcon className="size-4" />
        </Button>
      </div>
      <label className="flex flex-col gap-2 font-medium text-sm">
        {gt`Project name`}
        <Input
          data-qh-project-name=""
          value={name}
          disabled={pending}
          onChange={(e) => setName(e.target.value)}
          placeholder={gt`Enter a project name`}
          autoComplete="off"
        />
      </label>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-sm">{gt`Source folder`}</span>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending || hosts.length === 0}
                />
              }
            >
              <span className="max-w-52 truncate">{host?.label ?? gt`Choose a machine`}</span>
              <ChevronDownIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              {hosts.map((h) => (
                <MenuItem key={h.environmentId} onClick={() => changeHost(h.environmentId)}>
                  {h.label}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
        {host && canCreate ? (
          browsing ? (
            <QhFolderPicker
              key={host.environmentId}
              host={host}
              source={source}
              onSelect={(path) => {
                setSource(path);
                if (!title) setName(inferProjectTitleFromPath(path));
                setBrowsing(false);
              }}
              onCancel={() => setBrowsing(false)}
            />
          ) : (
            <div
              data-qh-source=""
              className="flex flex-col items-center gap-2 rounded-2xl border border-border/70 px-4 py-4 text-center"
            >
              <div className="flex items-center gap-1.5 text-muted-foreground text-sm">
                <FolderIcon className="size-4" />
                {source ? gt`Existing folder` : host.root ? gt`New folder` : gt`Choose a folder`}
              </div>
              {directory && (
                <div className="max-w-full break-all text-xs" dir="auto">
                  {directory}
                </div>
              )}
              <div className="flex gap-1">
                <Button
                  disabled={pending}
                  type="button"
                  variant="outline"
                  size="sm"
                  data-qh-browse-folder=""
                  onClick={() => setBrowsing(true)}
                >
                  {source ? <FolderOpenIcon className="size-4" /> : <PlusIcon className="size-4" />}
                  {source ? gt`Change folder` : gt`Add folder`}
                </Button>
                {source && (
                  <Button
                    disabled={pending}
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSource(null)}
                  >{gt`Remove`}</Button>
                )}
              </div>
            </div>
          )
        ) : (
          <span role="alert" className="text-muted-foreground text-sm">
            {host
              ? gt`This connection cannot add projects.`
              : gt`The environment is not connected.`}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button
          disabled={pending}
          type="button"
          variant="ghost"
          size="sm"
          onClick={more}
        >{gt`More options`}</Button>
        <Button type="submit" disabled={!valid} size="lg" data-qh-save-project="">
          {pending ? gt`Creating…` : gt`Create project`}
        </Button>
      </div>
    </form>
  );
}

function QhFolderPicker({
  host,
  source,
  onSelect,
  onCancel,
}: {
  readonly host: Host;
  readonly source: string | null;
  readonly onSelect: (path: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [query, setQuery] = useState(() =>
    source ? ensureBrowseDirectoryPath(source) : getAddProjectInitialQuery(host.basePath),
  );
  const path = getFilesystemBrowsePath(query, host.platform);
  const access = useFilesystemReadAccess(host.environmentId, messages);
  const enabled =
    access.canReadFiles &&
    path.isBrowsing &&
    path.directoryPath !== "" &&
    !isExplicitRelativeProjectPath(path.directoryPath);
  const listing = useEnvironmentQuery(
    enabled
      ? filesystemEnvironment.browse({
          environmentId: host.environmentId,
          input: { partialPath: path.directoryPath },
        })
      : null,
  );
  const data = enabled && !listing.isPending && !listing.error ? listing.data : null;
  const { visibleEntries, exactEntry } = filterFilesystemBrowseEntries(
    data?.entries ?? [],
    path.filterQuery,
  );
  const choice = data && (path.filterQuery ? exactEntry?.fullPath : data.parentPath);
  return (
    <div
      data-qh-choose-source=""
      className="flex min-h-0 flex-col gap-2 rounded-xl border border-border/70 p-3"
    >
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={gt`Parent folder`}
          disabled={!path.canBrowseUp || !path.parentPath}
          onClick={() => {
            if (path.parentPath) setQuery(path.parentPath);
          }}
        >
          <ArrowUpIcon className="size-4" />
        </Button>
        <Input
          value={query}
          aria-label={gt`Folder path`}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.key !== "Enter") return;
            event.preventDefault();
            if (exactEntry) setQuery(ensureBrowseDirectoryPath(exactEntry.fullPath));
          }}
        />
      </div>
      <div className="flex max-h-44 flex-col overflow-auto" key={path.directoryPath}>
        {visibleEntries.slice(0, 100).map((entry) => (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 justify-start"
            key={entry.fullPath}
            type="button"
            onClick={() => setQuery(ensureBrowseDirectoryPath(entry.fullPath))}
          >
            <FolderIcon className="size-4 shrink-0" />
            <span className="truncate" dir="auto">
              {entry.name}
            </span>
          </Button>
        ))}
        {visibleEntries.length > 100 && (
          <span className="p-2 text-muted-foreground text-xs">{gt`Type to narrow the list`}</span>
        )}
        {!visibleEntries.length && (
          <span role="status" className="p-2 text-muted-foreground text-xs">
            {access.isPending || (enabled && listing.isPending)
              ? gt`Loading…`
              : !access.canReadFiles
                ? gt`This connection cannot browse host folders.`
                : !enabled || listing.error
                  ? gt`Enter a valid folder path`
                  : gt`No subfolders`}
          </span>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{gt`Cancel`}</Button>
        <Button
          type="button"
          size="sm"
          disabled={!choice}
          onClick={() => {
            if (choice) onSelect(choice);
          }}
        >{gt`Use this folder`}</Button>
      </div>
    </div>
  );
}
