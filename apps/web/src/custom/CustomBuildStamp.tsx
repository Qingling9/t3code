import { useGT } from "gt-react";
import { memo } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { APP_VERSION } from "../branding";

export const CustomBuildStamp = memo(function CustomBuildStamp() {
  const gt = useGT();
  const version = APP_VERSION.startsWith("v") ? APP_VERSION : `v${APP_VERSION}`;
  const builtAt = import.meta.env.VITE_CUSTOM_BUILT_AT?.trim() || "";
  const label = builtAt ? `${version} · ${builtAt}` : version;

  return (
    <SharedTooltipTrigger
      label={gt`青凌harness ${{ label }}`}
      render={
        <div
          data-ql-build-stamp="1"
          className="select-text truncate px-2 pb-0.5 text-3xs leading-tight text-muted-foreground/45 tabular-nums"
        />
      }
    >
      {label}
    </SharedTooltipTrigger>
  );
});
