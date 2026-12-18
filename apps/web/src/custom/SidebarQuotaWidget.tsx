import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { ServerProvider } from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { memo, useMemo, useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
} from "../components/usage/usagePagePreferences";
import { environmentPresentations } from "../state/presentation";
import {
  collectBankedResetCredits,
  collectUpcomingForcedRefreshes,
  formatChineseCountdown,
  formatExactDateTime,
  type BankedResetCreditsSummary,
  type ForcedRefreshItem,
} from "./quotaResetUtils";

interface QuotaRow {
  readonly id: string;
  readonly driver: ServerProvider["driver"];
  readonly shortName: string;
  readonly fullName: string;
  readonly resetCredits: BankedResetCreditsSummary;
  readonly forcedRefreshes: readonly ForcedRefreshItem[];
  short?: LimitPoolWindow;
  weekly?: LimitPoolWindow;
  other?: LimitPoolWindow;
}

const PROVIDER_SHORT_LABELS: Record<string, string> = {
  codex: "Codex",
  antigravity: "AGY",
  claudeAgent: "Claude",
};

function resolveAntigravityNames(
  windowData: LimitPoolWindow,
  stem: string,
): { readonly shortName: string; readonly fullName: string } {
  if (
    /gemini/i.test(stem) ||
    /^gemini/i.test(windowData.id) ||
    /^(session|weekly)$/i.test(stem.trim())
  ) {
    return { shortName: "Gem", fullName: "AGY Gemini" };
  }
  if (/claude|gpt/i.test(stem) || /^3p/i.test(windowData.id)) {
    return { shortName: "C/G", fullName: "AGY Claude/GPT" };
  }
  return { shortName: stem.slice(0, 6) || "AGY", fullName: `AGY ${stem}` };
}

function buildQuotaRows(pools: readonly LimitPool[], now: number): readonly QuotaRow[] {
  const rows = new Map<string, QuotaRow>();
  for (const pool of pools) {
    const resetCredits = collectBankedResetCredits(pool, now);
    const forcedRefreshes = collectUpcomingForcedRefreshes(pool.driver, now);
    for (const w of displayLimitWindows(pool)) {
      if (!Number.isFinite(w.remainingPercent)) continue;
      const label = String(w.label || "");
      const stem = label.split(" · ")[0] ?? "";
      const period = w.kind === "weekly" ? "weekly" : w.kind === "session" ? "short" : null;
      const provider = PROVIDER_SHORT_LABELS[pool.driver] ?? pool.driver;
      const names =
        pool.driver === "antigravity"
          ? resolveAntigravityNames(w, stem)
          : { shortName: provider, fullName: provider };
      const key = `${pool.driver}|${names.fullName}`;
      let row = rows.get(key);
      if (!period || (row && row[period])) {
        const id = `${key}|${w.id}`;
        rows.set(id, {
          id,
          driver: pool.driver,
          shortName: names.shortName,
          fullName: `${names.fullName} ${label}`,
          resetCredits,
          forcedRefreshes,
          other: w,
        });
      } else {
        if (!row) {
          row = {
            id: key,
            driver: pool.driver,
            shortName: names.shortName,
            fullName: names.fullName,
            resetCredits,
            forcedRefreshes,
          };
          rows.set(key, row);
        }
        row[period] = w;
      }
    }
  }
  return Array.from(rows.values());
}

function QuotaCell({
  windowData,
  compact = false,
}: {
  readonly windowData: LimitPoolWindow | undefined;
  readonly compact?: boolean;
}) {
  if (!windowData) {
    return (
      <span
        style={{ opacity: 0.42, fontSize: compact ? 10 : 11 }}
        title="该时段暂无额度数据"
      >
        —
      </span>
    );
  }
  const percent = Math.min(100, Math.max(0, windowData.remainingPercent));
  const nextReset = windowData.resets[0]?.at;
  const hint = [
    windowData.label,
    `剩余 ${percent}%`,
    Number.isFinite(nextReset) ? `下次重置 ${formatExactDateTime(nextReset)}` : "",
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
      style={{
        minWidth: 0,
        textAlign: "center",
        fontVariantNumeric: "tabular-nums",
        fontSize: compact ? 10 : 11.5,
        opacity: compact ? 0.8 : 1,
      }}
    >
      <span style={{ fontWeight: compact ? 500 : 600 }}>{percent}%</span>
      <span
        style={{
          display: "block",
          height: compact ? 2 : 3,
          marginTop: compact ? 1.5 : 2,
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

function ResetCreditDots({
  row,
  now,
  onOpenUsageLimits,
}: {
  readonly row: QuotaRow;
  readonly now: number;
  readonly onOpenUsageLimits: () => void;
}) {
  const [bankedOpen, setBankedOpen] = useState(false);
  const [forcedOpen, setForcedOpen] = useState(false);
  const hasBanked = row.resetCredits.totalCount > 0;
  const hasForced = row.forcedRefreshes.length > 0;
  if (!hasBanked && !hasForced) return null;

  const bankedTooltip = row.resetCredits.items
    .map((item, idx) => {
      const exp = formatExactDateTime(item.expiresAt);
      const cd = formatChineseCountdown(item.expiresAt, now);
      return `第${idx + 1}次(${item.count}次)：${exp ? `${exp}（剩${cd}）` : "无到期时间"}`;
    })
    .join("\n");

  const forcedTooltip = row.forcedRefreshes
    .map((item) => {
      const atText = formatExactDateTime(item.at);
      const cd = formatChineseCountdown(item.at, now);
      return `强制刷新：${atText}（剩${cd}）${item.note ? ` · ${item.note}` : ""}`;
    })
    .join("\n");

  return (
    <span
      className="inline-flex shrink-0 items-center gap-1"
      onClick={(event) => event.stopPropagation()}
    >
      {hasBanked ? (
        <Popover open={bankedOpen} onOpenChange={setBankedOpen}>
          <PopoverTrigger
            openOnHover
            delay={120}
            render={
              <button
                type="button"
                data-ql-reset-dot={row.resetCredits.isExpiringSoon ? "expiring-soon" : "banked"}
                title={bankedTooltip || `可用重置次数：${row.resetCredits.totalCount} 次`}
                aria-label={`可用重置次数 ${row.resetCredits.totalCount} 次`}
                className="inline-flex items-center gap-0.5 rounded px-0.5 py-0.5 transition-opacity hover:opacity-100"
              />
            }
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "9999px",
                display: "inline-block",
                backgroundColor: row.resetCredits.isExpiringSoon ? "#ea580c" : "#eab308",
                boxShadow: row.resetCredits.isExpiringSoon
                  ? "0 0 0 1.5px color-mix(in srgb, #ea580c 28%, transparent)"
                  : "0 0 0 1.5px color-mix(in srgb, #eab308 26%, transparent)",
              }}
            />
            {row.resetCredits.totalCount > 1 ? (
              <span
                style={{
                  fontSize: 9.5,
                  lineHeight: 1,
                  fontWeight: 600,
                  color: row.resetCredits.isExpiringSoon ? "#ea580c" : "#ca8a04",
                }}
              >
                {row.resetCredits.totalCount}
              </span>
            ) : null}
          </PopoverTrigger>
          <PopoverPopup side="right" align="end" className="w-68 p-3 text-xs">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  {row.fullName} · 可用重置次数（{row.resetCredits.totalCount}次）
                </span>
                {row.resetCredits.isExpiringSoon ? (
                  <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-medium text-orange-600 dark:text-orange-400">
                    7天内到期
                  </span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5 tabular-nums text-muted-foreground">
                {row.resetCredits.items.map((item, idx) => {
                  const exp = formatExactDateTime(item.expiresAt);
                  const cd = formatChineseCountdown(item.expiresAt, now);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-0.5 rounded-md bg-muted/40 px-2 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground/90">
                          {item.accountLabel ? `${item.accountLabel} · ` : ""}
                          {item.label || `第 ${idx + 1} 次`}
                        </span>
                        <span>{item.count} 次</span>
                      </div>
                      <div
                        className={
                          item.isExpiringSoon
                            ? "text-[11px] font-medium text-orange-600 dark:text-orange-400"
                            : "text-[11px]"
                        }
                      >
                        {exp ? `到期：${exp}（剩 ${cd}）` : "到期时间：未提供"}
                      </div>
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setBankedOpen(false);
                  onOpenUsageLimits();
                }}
                className="text-left text-[11px] font-medium text-primary hover:underline"
              >
                打开限额详情页查看与使用 ›
              </button>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}

      {hasForced ? (
        <Popover open={forcedOpen} onOpenChange={setForcedOpen}>
          <PopoverTrigger
            openOnHover
            delay={120}
            render={
              <button
                type="button"
                data-ql-forced-refresh-dot="1"
                title={forcedTooltip}
                aria-label="即将到来的强制固定刷新"
                className="inline-flex items-center rounded p-0.5 transition-opacity hover:opacity-100"
              />
            }
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "9999px",
                display: "inline-block",
                backgroundColor: "#ef4444",
                boxShadow: "0 0 0 1.5px color-mix(in srgb, #ef4444 28%, transparent)",
              }}
            />
          </PopoverTrigger>
          <PopoverPopup side="right" align="end" className="w-64 p-3 text-xs">
            <div className="flex flex-col gap-1.5">
              <div className="font-medium text-red-600 dark:text-red-400">
                {row.fullName} · 即将强制固定刷新
              </div>
              <div className="flex flex-col gap-1 tabular-nums text-muted-foreground">
                {row.forcedRefreshes.map((item) => (
                  <div key={item.id} className="rounded-md bg-red-500/10 px-2 py-1.5">
                    <div className="font-medium text-foreground">
                      预计：{formatExactDateTime(item.at)}
                    </div>
                    <div className="text-[11px]">
                      剩余 {formatChineseCountdown(item.at, now)}
                      {item.note ? ` · ${item.note}` : ""}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </span>
  );
}

const GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "minmax(58px, 1fr) 28px 34px minmax(52px, auto)",
  alignItems: "center",
  gap: 5,
  textAlign: "center",
} as const;

export const SidebarQuotaWidget = memo(function SidebarQuotaWidget() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const navigate = useNavigate();

  const { rows, now } = useMemo(() => {
    const currentNow = Date.now();
    try {
      return {
        rows: buildQuotaRows(collectLimitPools(collectLimitAccounts(presentations), currentNow), currentNow),
        now: currentNow,
      };
    } catch {
      return { rows: [], now: currentNow };
    }
  }, [presentations]);

  const openUsageLimits = () => {
    const current = readUsagePagePreferences();
    if (current.metric !== "limits") {
      saveUsagePagePreferences({ ...current, metric: "limits" });
    }
    void navigate({ to: "/usage" });
  };

  const shortWindows = rows.flatMap((row) => (row.short ? [row.short] : []));
  const isFiveHours =
    shortWindows.length > 0 &&
    shortWindows.every(
      (w) =>
        /5\s*(?:[- ]?hour|h\b|小时)/i.test(w.label) ||
        w.members[0]?.window.windowDurationMins === 300,
    );

  return (
    <div
      data-ql-quota="1"
      className="w-full min-w-0 rounded-lg px-2 py-1.5 transition-colors hover:bg-sidebar-accent/70"
      style={{
        display: "grid",
        gap: 6,
        fontSize: 11.5,
        lineHeight: "15px",
        overflowY: "auto",
        maxHeight: "min(28vh, 210px)",
      }}
    >
      <button
        type="button"
        aria-label="剩余额度，打开限额详情"
        onClick={openUsageLimits}
        style={{ ...GRID_STYLE, fontSize: 10.5, opacity: 0.72, cursor: "pointer" }}
        className="w-full text-left"
      >
        <span className="truncate text-left">剩余额度</span>
        <span>{isFiveHours ? "5时" : "短"}</span>
        <span>本周</span>
        <span className="text-right">周重置</span>
      </button>

      {rows.length > 0 ? (
        rows.map((row) => {
          const weeklyWindow = row.weekly ?? row.other;
          const weeklyResetAt = weeklyWindow?.resets[0]?.at;
          const countdown = formatChineseCountdown(weeklyResetAt, now);
          const resetTip = weeklyResetAt
            ? `周重置：${formatExactDateTime(weeklyResetAt)}`
            : "暂无周重置时间";
          return (
            <div key={row.id} style={GRID_STYLE} className="min-w-0">
              <button
                type="button"
                onClick={openUsageLimits}
                title={row.fullName}
                className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left"
              >
                <ProviderInstanceIcon
                  driverKind={row.driver}
                  displayName={row.fullName}
                  indicatorBackground="var(--sidebar)"
                  className="size-3.5 shrink-0"
                  iconClassName="size-3.5 text-foreground/85"
                />
                <span className="truncate text-[11.5px] font-medium text-foreground/90">
                  {row.shortName}
                </span>
              </button>

              {row.other ? (
                <button
                  type="button"
                  onClick={openUsageLimits}
                  style={{ gridColumn: "2 / 4", cursor: "pointer" }}
                >
                  <QuotaCell windowData={row.other} />
                </button>
              ) : (
                <>
                  <button type="button" onClick={openUsageLimits} style={{ cursor: "pointer" }}>
                    <QuotaCell windowData={row.short} compact />
                  </button>
                  <button type="button" onClick={openUsageLimits} style={{ cursor: "pointer" }}>
                    <QuotaCell windowData={row.weekly} />
                  </button>
                </>
              )}

              <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                <button
                  type="button"
                  onClick={openUsageLimits}
                  title={resetTip}
                  className="cursor-pointer text-right text-[10.5px] text-muted-foreground tabular-nums hover:text-foreground"
                >
                  {countdown ?? "—"}
                </button>
                <ResetCreditDots row={row} now={now} onOpenUsageLimits={openUsageLimits} />
              </div>
            </div>
          );
        })
      ) : (
        <button
          type="button"
          onClick={openUsageLimits}
          className="cursor-pointer truncate text-left text-[11px] opacity-70 hover:opacity-100"
        >
          查看限额详情 ›
        </button>
      )}
    </div>
  );
});
