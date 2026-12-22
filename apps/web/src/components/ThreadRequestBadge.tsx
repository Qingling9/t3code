import type {
  resolveThreadRequest,
  ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { useGT } from "gt-react";

import { cn } from "../lib/utils";
import {
  CircleHelpFilledIcon,
  ShieldAlertFilledIcon,
  UserAlertFilledIcon,
  UserFilledIcon,
} from "./Icons";

type ThreadRequest = NonNullable<ReturnType<typeof resolveThreadRequest>>;

const REQUEST_ICONS = {
  input: CircleHelpFilledIcon,
  action: UserAlertFilledIcon,
  request: UserFilledIcon,
  approval: ShieldAlertFilledIcon,
};

export function isThreadRequest(status: ThreadListStatus): status is ThreadRequest {
  return status in REQUEST_ICONS;
}

export function threadRequestLabel(gt: ReturnType<typeof useGT>, request: ThreadRequest) {
  switch (request) {
    case "approval":
      return gt({ context: "thread status: needs approval" })`Approval`;
    case "input":
      return gt({ context: "thread status: needs user input" })`Input`;
    case "action":
      return gt({
        context: "thread status: the agent waits until the user does something outside the thread",
      })`Needs you`;
    case "request":
      return gt({ context: "thread status: guest request" })`Request`;
  }
}

export const requestBackground = {
  approval: "bg-warning",
  input: "bg-info-foreground",
  action: "bg-info-foreground",
  request: "bg-guest-foreground",
};

export function ThreadRequestBadge({
  request,
  label,
  compact = false,
}: {
  request: ThreadRequest;
  label: string;
  compact?: boolean | "mobile";
}) {
  const Icon = REQUEST_ICONS[request];
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center justify-center gap-1 rounded-md align-middle text-xs leading-none font-semibold whitespace-nowrap forced-colors:outline",
        compact === true ? "w-5" : compact === "mobile" ? "w-5 md:w-auto md:px-1.5" : "px-1.5",
        requestBackground[request],
        request === "approval"
          ? "text-foreground dark:text-background"
          : "text-white dark:text-background",
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span
        className={
          compact === true ? "sr-only" : compact === "mobile" ? "sr-only md:not-sr-only" : undefined
        }
      >
        {label}
      </span>
    </span>
  );
}
