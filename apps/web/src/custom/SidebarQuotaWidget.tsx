import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { memo, useMemo } from "react";

import { environmentPresentations } from "../state/presentation";

interface QuotaRow {
  readonly id: string;
  readonly name: string;
  short?: LimitPoolWindow;
  weekly?: LimitPoolWindow;
  other?: LimitPoolWindow;
}

const PROVIDER_LABELS: Record<string, string> = {
  codex: "Codex",
  antigravity: "AGY",
  claudeAgent: "Claude",
};

function buildQuotaRows(pools: readonly LimitPool[]): readonly QuotaRow[] {
  const rows = new Map<string, QuotaRow>();
  for (const pool of pools) {
    for (const w of displayLimitWindows(pool)) {
      if (!Number.isFinite(w.remainingPercent)) continue;
      const label = String(w.label || "");
      const stem = label.split(" · ")[0] ?? "";
      const period = w.kind === "weekly" ? "weekly" : w.kind === "session" ? "short" : null;
      const provider = PROVIDER_LABELS[pool.driver] ?? pool.driver;
      const group =
        pool.driver !== "antigravity"
          ? provider
          : /gemini/i.test(stem)
            ? "AGY Gemini"
            : /claude|gpt/i.test(stem)
              ? "AGY Claude/GPT"
              : `AGY ${stem}`;
      const key = `${pool.driver}|${group}`;
      let row = rows.get(key);
      if (!period || (row && row[period])) {
        const id = `${key}|${w.id}`;
        rows.set(id, { id, name: `${provider} ${label}`, other: w });
      } else {
        if (!row) {
          row = { id: key, name: group };
          rows.set(key, row);
        }
        row[period] = w;
      }
    }
  }
  return Array.from(rows.values());
}

function QuotaCell({ windowData }: { readonly windowData: LimitPoolWindow | undefined }) {
  if (!windowData) {
    return (
      <span style={{ opacity: 0.48 }} title="该时段暂无额度数据">
        —
      </span>
    );
  }
  const percent = Math.min(100, Math.max(0, windowData.remainingPercent));
  const nextReset = windowData.resets[0]?.at;
  const hint = [
    windowData.label,
    `剩余 ${percent}%`,
    Number.isFinite(nextReset)
      ? `下次重置 ${new Date(nextReset!).toLocaleString("zh-CN", {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const color =
    percent <= 10
      ? "var(--destructive, #dc4444)"
      : percent <= 20
        ? "var(--warning, #d97706)"
        : "var(--primary, currentColor)";

  return (
    <span
      title={hint}
      aria-label={hint}
      style={{ minWidth: 0, textAlign: "center", fontVariantNumeric: "tabular-nums" }}
    >
      <span style={{ fontWeight: 550 }}>{percent}%</span>
      <span
        style={{
          display: "block",
          height: 3,
          marginTop: 2,
          background: "color-mix(in srgb, currentColor 11%, transparent)",
          borderRadius: 4,
          overflow: "hidden",
        }}
      >
        <span
          style={{
            display: "block",
            width: `${percent}%`,
            height: "100%",
            background: color,
            opacity: percent <= 20 ? 1 : 0.72,
          }}
        />
      </span>
    </span>
  );
}

const GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(34px, 21%) minmax(34px, 21%)",
  alignItems: "center",
  gap: 8,
  textAlign: "center",
} as const;

const CAPTION_STYLE = {
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
  overflow: "hidden",
  textAlign: "left",
} as const;

export const SidebarQuotaWidget = memo(function SidebarQuotaWidget() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const navigate = useNavigate();

  const rows = useMemo(() => {
    try {
      return buildQuotaRows(collectLimitPools(collectLimitAccounts(presentations), Date.now()));
    } catch {
      return [];
    }
  }, [presentations]);

  const shortWindows = rows.flatMap((row) => (row.short ? [row.short] : []));
  const isFiveHours =
    shortWindows.length > 0 &&
    shortWindows.every(
      (w) =>
        /5\s*(?:[- ]?hour|h\b|小时)/i.test(w.label) ||
        w.members[0]?.window.windowDurationMins === 300,
    );

  return (
    <button
      type="button"
      data-ql-quota="1"
      aria-label="剩余额度，打开用量详情"
      onClick={() => void navigate({ to: "/usage" })}
      className="w-full min-w-0 rounded-lg hover:bg-sidebar-accent focus-visible:ring-2"
      style={{
        padding: "7px 8px",
        display: "grid",
        gap: 7,
        fontSize: 12,
        lineHeight: "16px",
        cursor: "pointer",
        overflowY: "auto",
        maxHeight: "min(28vh, 205px)",
      }}
    >
      <span style={{ ...GRID_STYLE, fontSize: 11, opacity: 0.74 }}>
        <span style={CAPTION_STYLE}>剩余额度</span>
        <span>{isFiveHours ? "5 小时" : "短期"}</span>
        <span>本周</span>
      </span>
      {rows.length > 0 ? (
        rows.map((row) => (
          <span key={row.id} style={GRID_STYLE}>
            <span style={CAPTION_STYLE} title={row.name}>
              {row.name}
            </span>
            {row.other ? (
              <span style={{ gridColumn: "2 / 4" }}>
                <QuotaCell windowData={row.other} />
              </span>
            ) : (
              <>
                <QuotaCell windowData={row.short} />
                <QuotaCell windowData={row.weekly} />
              </>
            )}
          </span>
        ))
      ) : (
        <span style={{ ...CAPTION_STYLE, opacity: 0.7 }}>查看用量详情 ›</span>
      )}
    </button>
  );
});
