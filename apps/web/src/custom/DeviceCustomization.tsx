import { useGT } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import type { EnvironmentOption } from "../components/BranchToolbar.logic";
import { openThreadHandoffDialog, readCanMoveThreads } from "../state/threadHandoff";

interface HostLike {
  readonly label?: string | null;
  readonly connection?: { readonly phase?: string } | null;
}

interface HandoffThreadLike {
  readonly id: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly archivedAt: string | null;
  readonly lineage: { readonly relationshipToParent: string | null };
  readonly handoff: Parameters<typeof threadCanStartHandoff>[0];
}

export function formatCustomMachineLabel(label: string | null | undefined): string {
  switch (
    String(label ?? "")
      .trim()
      .toLowerCase()
  ) {
    case "qing0_lap":
      return "笔记本";
    case "qingling":
      return "台式机";
    default:
      return label || "当前设备";
  }
}

export function mapCustomDraftEnvironments(
  environments: readonly EnvironmentOption[],
): readonly EnvironmentOption[] {
  return environments.map((entry) => {
    const label = formatCustomMachineLabel(entry.label);
    return label === entry.label ? entry : { ...entry, label };
  });
}

export function CurrentDeviceHandoffStrip({
  thread,
  host,
  runtime,
  children,
}: {
  readonly thread: HandoffThreadLike;
  readonly host: HostLike | null | undefined;
  readonly runtime: Parameters<typeof threadRuntimeIsActive>[0];
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const label = host?.label || thread.environmentId;
  const name = formatCustomMachineLabel(label);
  const offline = host?.connection?.phase !== "connected";
  const idle = !threadRuntimeIsActive(runtime) && runtime?.status !== "waiting";
  const allowed =
    !offline &&
    idle &&
    thread.archivedAt === null &&
    thread.lineage.relationshipToParent !== "subagent" &&
    threadCanStartHandoff(thread.handoff) &&
    readCanMoveThreads(thread.environmentId);

  const hint = offline
    ? gt`设备未连接`
    : !idle
      ? gt`本轮结束后可接续`
      : allowed
        ? gt`在另一台设备上继续`
        : gt`当前对话暂不可接续`;
  const title = `${label} · ${hint}`;

  const handleClick = () => {
    if (allowed && readCanMoveThreads(thread.environmentId)) {
      openThreadHandoffDialog(scopeThreadRef(thread.environmentId, thread.id));
    }
  };

  return (
    <div
      data-ql-host={name}
      className="pointer-events-auto"
      style={{ display: "flex", gap: 5, alignItems: "center", minWidth: 0, flexWrap: "wrap" }}
    >
      <SharedTooltipTrigger render={<span className="inline-flex max-w-full" />} label={title}>
        <button
          type="button"
          disabled={!allowed}
          onClick={handleClick}
          aria-label={gt`运行于${{ name }}，${{ hint }}`}
          className="text-muted-foreground rounded-md enabled:hover:bg-muted enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 12,
            lineHeight: "18px",
            maxWidth: "100%",
            minHeight: 26,
            padding: "2px 8px",
            cursor: allowed ? "pointer" : "default",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              height: 6,
              width: 6,
              flexShrink: 0,
              borderRadius: 9,
              background: offline ? "var(--destructive, #cf5555)" : "#269b75",
            }}
          />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {gt`运行于 ${{ name }}`}
          </span>
          {allowed ? (
            <span aria-hidden="true" style={{ fontSize: 14 }}>
              ⇄
            </span>
          ) : null}
        </button>
      </SharedTooltipTrigger>
      {children ? <div style={{ minWidth: 0, flex: "1 1 180px" }}>{children}</div> : null}
    </div>
  );
}
