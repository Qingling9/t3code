import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPresentations,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { memo, useState } from "react";

import { useNowMinute } from "../hooks/useNowMinute";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { Button } from "../components/ui/button";
import { QuotaResetNotices } from "./QuotaResetNotices";
import { useQuotaDotRead, useResetNotices } from "./useQuotaResetAnnouncements";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
} from "../components/usage/usagePagePreferences";
import { environmentPresentations } from "../state/presentation";
import {
  bankedFingerprint,
  quotaCopy,
  formatChineseCountdown,
  formatExactDateTime,
} from "./quotaResetUtils";

interface QuotaRow {
  readonly id: string;
  readonly driver: ServerProvider["driver"];
  readonly shortName: string;
  readonly fullName: string;
  readonly pool: LimitPool;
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

function quotaRowsFor(input: LimitPresentations, now: number) {
  try {
    return buildQuotaRows(collectLimitPools(collectLimitAccounts(input), now));
  } catch {
    return [];
  }
}

function buildQuotaRows(pools: readonly LimitPool[]): readonly QuotaRow[] {
  const rows = new Map<string, QuotaRow>();
  for (const pool of pools) {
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
          pool,
          other: w,
        });
      } else {
        if (!row) {
          row = {
            id: key,
            driver: pool.driver,
            shortName: names.shortName,
            fullName: names.fullName,
            pool,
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
      <Tooltip>
        <TooltipTrigger render={<span />} style={{ opacity: 0.42, fontSize: compact ? 10 : 11 }}>
          –
        </TooltipTrigger>
        <TooltipPopup>{quotaCopy.noWindow}</TooltipPopup>
      </Tooltip>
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
        : "light-dark(#536fa7,#9fbaeb)";

  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        aria-label={hint}
        data-qh-quota-ring={compact ? "short" : "long"}
        className="relative mx-auto grid place-items-center font-semibold tabular-nums"
        style={{
          width: compact ? 36 : 38,
          height: compact ? 36 : 38,
          color: percent <= 20 ? color : undefined,
          fontSize: percent > 99 ? 9.5 : 10.5,
          letterSpacing: "-.025em",
        }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 40 40"
          className="pointer-events-none absolute inset-0 size-full -rotate-90"
          fill="none"
          strokeWidth="2.7"
        >
          <circle cx="20" cy="20" r="18" stroke="currentColor" opacity=".12" />
          {percent > 0 && (
            <circle
              cx="20"
              cy="20"
              r="18"
              pathLength="100"
              stroke={color}
              strokeLinecap="round"
              strokeDasharray={String(percent) + " 100"}
              opacity={percent <= 20 ? 1 : compact ? 0.7 : 0.86}
            />
          )}
        </svg>
        <span>{percent > 0 && percent < 1 ? "<1" : Math.floor(percent)}%</span>
      </TooltipTrigger>
      <TooltipPopup>{hint}</TooltipPopup>
    </Tooltip>
  );
}

function ResetCreditDots({
  row,
  onOpenUsageLimits,
}: {
  readonly row: QuotaRow;
  readonly onOpenUsageLimits: () => void;
}) {
  const [bankedOpen, setBankedOpen] = useState(false);
  const notices = useResetNotices(row.pool);
  const { resetCredits, now } = notices;
  const banked = useQuotaDotRead(`banked:${row.driver}`, bankedFingerprint(resetCredits));
  const hasBanked = resetCredits.totalCount > 0 && !banked.read;
  const applies =
    row.driver !== "antigravity" ||
    row.shortName === "Gem" ||
    (row.shortName === "C/G" && notices.appliesToAll);
  const hasRed = applies && notices.hasPending && !notices.red.read;
  if (!hasBanked && !hasRed) return null;

  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {hasBanked ? (
        <Popover open={bankedOpen} onOpenChange={setBankedOpen}>
          <PopoverTrigger
            openOnHover
            delay={120}
            render={
              <button
                type="button"
                data-ql-reset-dot={resetCredits.isExpiringSoon ? "expiring-soon" : "banked"}
                aria-label={`${quotaCopy.credits} ${resetCredits.totalCount} 次`}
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
                backgroundColor: resetCredits.isExpiringSoon ? "#ea580c" : "#eab308",
                boxShadow: resetCredits.isExpiringSoon
                  ? "0 0 0 1.5px color-mix(in srgb, #ea580c 28%, transparent)"
                  : "0 0 0 1.5px color-mix(in srgb, #eab308 26%, transparent)",
              }}
            />
            {resetCredits.totalCount > 1 ? (
              <span
                style={{
                  fontSize: 9.5,
                  lineHeight: 1,
                  fontWeight: 600,
                  color: resetCredits.isExpiringSoon ? "#ea580c" : "#ca8a04",
                }}
              >
                {resetCredits.totalCount}
              </span>
            ) : null}
          </PopoverTrigger>
          <PopoverPopup side="right" align="end" width="md" padding="compact">
            <div className="flex flex-col gap-2 text-xs whitespace-normal">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  {row.fullName} · {quotaCopy.credits}（{resetCredits.totalCount}次）
                </span>
                {resetCredits.isExpiringSoon ? (
                  <span className="rounded bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground">
                    7天内到期
                  </span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5 tabular-nums text-muted-foreground">
                {resetCredits.items.map((item, idx) => {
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
                            ? "text-2xs font-medium text-warning-foreground"
                            : "text-2xs"
                        }
                      >
                        {exp ? quotaCopy.expiration(exp, cd) : quotaCopy.noExpiry}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBankedOpen(false);
                    onOpenUsageLimits();
                  }}
                  className="text-left text-2xs font-medium text-primary hover:underline"
                >
                  {quotaCopy.details}
                </button>
                <Button
                  size="micro"
                  onClick={() => {
                    setBankedOpen(false);
                    banked.toggle();
                  }}
                >
                  {quotaCopy.markRead}
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}

      {hasRed ? (
        <Popover>
          <PopoverTrigger
            openOnHover
            delay={120}
            render={
              <button
                type="button"
                data-ql-forced-refresh-dot="1"
                aria-label={`${row.fullName} · ${quotaCopy.unread}${quotaCopy.notices}`}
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
          <PopoverPopup side="right" align="end" width="md" padding="compact">
            <div className="mb-2 text-xs font-medium text-foreground">
              {row.fullName} · {quotaCopy.notices}
            </div>
            <QuotaResetNotices notices={notices} now={now} />
          </PopoverPopup>
        </Popover>
      ) : null}
    </span>
  );
}

const GRID_STYLE = {
  display: "grid",
  gridColumn: "1 / -1",
  gridTemplateColumns: "subgrid",
  alignItems: "center",
  gap: 5,
  textAlign: "center",
} as const;

export const SidebarQuotaWidget = memo(function SidebarQuotaWidget() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const navigate = useNavigate();

  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const rows = quotaRowsFor(presentations, now);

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
      className="w-full min-w-0 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/70"
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) 36px 38px max-content max-content",
        columnGap: 5,
        rowGap: 4,
        fontSize: 11.5,
        lineHeight: "15px",
        overflowY: "auto",
        maxHeight: "min(28vh, 210px)",
      }}
    >
      <button
        type="button"
        aria-label={quotaCopy.openLimits}
        onClick={openUsageLimits}
        style={{ ...GRID_STYLE, fontSize: 10.5, opacity: 0.72, cursor: "pointer" }}
        className="w-full text-left"
      >
        <span className="truncate text-left">{quotaCopy.remainingQuota}</span>
        <span>{isFiveHours ? "5时" : "短"}</span>
        <span>{quotaCopy.thisWeek}</span>
        <span className="text-right">{quotaCopy.weeklyReset}</span>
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
              <Tooltip>
                <TooltipTrigger
                  render={<button type="button" />}
                  onClick={openUsageLimits}
                  aria-label={row.fullName}
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left"
                >
                  <ProviderInstanceIcon
                    driverKind={row.driver}
                    displayName={row.fullName}
                    indicatorBackground="var(--sidebar)"
                    className="size-3.5 shrink-0"
                    iconClassName="size-3.5 text-foreground/85"
                  />
                  <span
                    style={{ fontSize: 11.5 }}
                    className="truncate font-medium text-foreground/90"
                  >
                    {row.shortName}
                  </span>
                </TooltipTrigger>
                <TooltipPopup>{row.fullName}</TooltipPopup>
              </Tooltip>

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

              <div
                className="flex items-center justify-end whitespace-nowrap"
                data-qh-weekly-countdown=""
              >
                <Tooltip>
                  <TooltipTrigger
                    render={<button type="button" />}
                    onClick={openUsageLimits}
                    aria-label={resetTip}
                    style={{ fontSize: 10.5 }}
                    className="cursor-pointer text-right text-muted-foreground tabular-nums hover:text-foreground"
                  >
                    {countdown ?? "–"}
                  </TooltipTrigger>
                  <TooltipPopup>{resetTip}</TooltipPopup>
                </Tooltip>
              </div>
              <div className="flex items-center justify-start">
                <ResetCreditDots row={row} onOpenUsageLimits={openUsageLimits} />
              </div>
            </div>
          );
        })
      ) : (
        <button
          type="button"
          onClick={openUsageLimits}
          style={{ gridColumn: "1 / -1" }}
          className="cursor-pointer truncate text-left text-2xs opacity-70 hover:opacity-100"
        >
          {quotaCopy.viewLimits}
        </button>
      )}
    </div>
  );
});
