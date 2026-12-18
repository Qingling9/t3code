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

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function formatCompactCountdown(targetAt: number | undefined, now: number): string | null {
  if (targetAt === undefined || !Number.isFinite(targetAt)) return null;
  const remaining = targetAt - now;
  if (remaining <= 0) return "即将";
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  const minutes = Math.max(1, Math.floor((remaining % HOUR_MS) / MINUTE_MS));
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  if (hours > 0) return `${hours}时${minutes > 0 ? `${minutes}分` : ""}`;
  return `${minutes}分`;
}

function formatResetTooltip(targetAt: number | undefined, label: string): string {
  if (targetAt === undefined || !Number.isFinite(targetAt)) return `${label}：暂无重置时间`;
  const formatted = new Date(targetAt).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${label}：${formatted}`;
}

function resolveAntigravityGroup(windowData: LimitPoolWindow, stem: string): string {
  if (
    /gemini/i.test(stem) ||
    /^gemini/i.test(windowData.id) ||
    /^(session|weekly)$/i.test(stem.trim())
  ) {
    return "AGY Gemini";
  }
  if (/claude|gpt/i.test(stem) || /^3p/i.test(windowData.id)) {
    return "AGY Claude/GPT";
  }
  return `AGY ${stem}`;
}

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
        pool.driver === "antigravity" ? resolveAntigravityGroup(w, stem) : provider;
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

function WeeklyResetCell({
  windowData,
  now,
}: {
  readonly windowData: LimitPoolWindow | undefined;
  readonly now: number;
}) {
  const nextReset = windowData?.resets[0]?.at;
  const text = formatCompactCountdown(nextReset, now);
  if (!text) {
    return (
      <span style={{ opacity: 0.42, fontSize: 11 }} title="暂无周重置时间">
        —
      </span>
    );
  }
  const tooltip = formatResetTooltip(nextReset, "周重置时间");
  return (
    <span
      title={tooltip}
      aria-label={tooltip}
      style={{
        fontSize: 10.5,
        opacity: 0.72,
        whiteSpace: "nowrap",
        textAlign: "right",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {text}
    </span>
  );
}

const GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 34px 34px 48px",
  alignItems: "center",
  gap: 6,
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

  const { rows, now } = useMemo(() => {
    const currentNow = Date.now();
    try {
      return {
        rows: buildQuotaRows(collectLimitPools(collectLimitAccounts(presentations), currentNow)),
        now: currentNow,
      };
    } catch {
      return { rows: [], now: currentNow };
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
        <span>{isFiveHours ? "5时" : "短期"}</span>
        <span>本周</span>
        <span style={{ textAlign: "right" }}>周重置</span>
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
            <WeeklyResetCell windowData={row.weekly ?? row.other} now={now} />
          </span>
        ))
      ) : (
        <span style={{ ...CAPTION_STYLE, opacity: 0.7 }}>查看用量详情 ›</span>
      )}
    </button>
  );
});
