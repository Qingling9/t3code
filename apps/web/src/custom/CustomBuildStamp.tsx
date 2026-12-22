import { useGT } from "gt-react";
import { memo, useRef, useState } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Popover, PopoverPopup } from "../components/ui/popover";
import { APP_VERSION } from "../branding";
import { useOfficialRelease } from "./QhOfficialNotice";
import { qhProductVersion, qhUpstreamTag } from "./qhVersion";

export const CustomBuildStamp = memo(function CustomBuildStamp() {
  return <QhVersionLabel version={APP_VERSION} sidebar />;
});

/** For this installed application only. A remote host can have a different T3 baseline. */
export function QhVersionLabel({
  version,
  sidebar = false,
  onCopy,
}: {
  version: string;
  sidebar?: boolean;
  onCopy?: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const release = useOfficialRelease();
  const base = import.meta.env.QH_MANIFEST?.base ?? qhUpstreamTag;
  const display = qhProductVersion(version);
  const label = `青凌 Harness ${display}`;
  const builtAt = import.meta.env.VITE_CUSTOM_BUILT_AT?.trim() || "";
  const status = release.failedAt
    ? gt`Latest check failed`
    : !release.tag || !release.checkedAt
      ? gt`Not checked yet`
      : release.tag === base
        ? gt`Matched at last check`
        : gt`Different from the T3 base`;
  const details = (
    <span className="flex max-w-[min(17rem,75vw)] flex-col gap-1.5 text-left text-xs leading-normal tabular-nums">
      <span className="font-semibold">{label}</span>
      <span className="flex items-baseline justify-between gap-5">
        <span>{gt`T3 base version`}</span>
        <span className="font-mono">{base}</span>
      </span>
      {release.tag && release.checkedAt > 0 ? (
        <span className="flex items-baseline justify-between gap-5">
          <span>{gt`Last known T3 stable`}</span>
          <span className="font-mono">{release.tag}</span>
        </span>
      ) : null}
      <span className="border-t border-current/15 pt-1.5">
        {status}
        {release.checkedAt > 0 && release.tag ? (
          <span className="mt-0.5 block opacity-80">
            {new Date(release.checkedAt).toLocaleString()}
          </span>
        ) : null}
      </span>
      {version !== display || builtAt ? (
        <span className="break-all text-2xs opacity-75">
          {[version, builtAt].filter(Boolean).join(" · ")}
        </span>
      ) : null}
      {onCopy ? <span>{gt`Copy version`}</span> : null}
    </span>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        disabled={open}
        align="start"
        label={details}
        render={
          <button
            type="button"
            ref={anchor}
            aria-label={onCopy ? gt`Copy version ${{ version }}` : label}
            aria-expanded={open}
            aria-haspopup="dialog"
            data-ql-build-stamp={sidebar ? "1" : undefined}
            className={
              sidebar
                ? "w-full cursor-help truncate rounded px-2 pb-0.5 text-left text-2xs leading-tight text-muted-foreground tabular-nums hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
                : "max-w-full cursor-pointer rounded text-left tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-inset"
            }
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setOpen(true);
            }}
            onClick={() => (onCopy ? onCopy() : setOpen(!open))}
          />
        }
      >
        {label}
      </SharedTooltipTrigger>
      <PopoverPopup anchor={anchor} side="top" align="start" padding="compact" aria-label={label}>
        {details}
      </PopoverPopup>
    </Popover>
  );
}
