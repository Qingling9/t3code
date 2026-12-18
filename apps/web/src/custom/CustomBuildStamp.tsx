import { memo } from "react";

import { APP_VERSION } from "../branding";

export const CustomBuildStamp = memo(function CustomBuildStamp() {
  const version = APP_VERSION.startsWith("v") ? APP_VERSION : `v${APP_VERSION}`;
  const builtAt = import.meta.env.VITE_CUSTOM_BUILT_AT?.trim() || "";
  const label = builtAt ? `${version} · ${builtAt}` : version;

  return (
    <div
      data-ql-build-stamp="1"
      title={`qingling code ${label}`}
      className="select-text truncate px-2 pb-0.5 text-[10px] leading-tight text-muted-foreground/45 tabular-nums"
    >
      {label}
    </div>
  );
});
