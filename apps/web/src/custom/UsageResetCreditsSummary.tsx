import type { LimitPool } from "@t3tools/shared/usageLimits";
import { FlameIcon, TicketIcon } from "lucide-react";
import { memo } from "react";

import {
  collectBankedResetCredits,
  collectUpcomingForcedRefreshes,
  formatChineseCountdown,
  formatExactDateTime,
} from "./quotaResetUtils";

export const UsageResetCreditsSummary = memo(function UsageResetCreditsSummary({
  pool,
  now,
}: {
  readonly pool: LimitPool;
  readonly now: number;
}) {
  const banked = collectBankedResetCredits(pool, now);
  const forced = collectUpcomingForcedRefreshes(pool.driver, now);
  const anyAccountReportsCredits = pool.accounts.some(
    (account) => account.limits.resetCredits !== undefined,
  );
  if (!anyAccountReportsCredits && forced.length === 0) return null;

  return (
    <div
      data-ql-reset-credits="1"
      className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground"
    >
      {anyAccountReportsCredits ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium text-foreground/90">
              <TicketIcon
                className="size-3.5 shrink-0"
                style={{
                  color:
                    banked.totalCount > 0
                      ? banked.isExpiringSoon
                        ? "#ea580c"
                        : "#eab308"
                      : undefined,
                }}
                aria-hidden
              />
              <span>
                可用重置次数：
                <strong className="font-semibold text-foreground">{banked.totalCount}</strong> 次
              </span>
            </span>
            {banked.isExpiringSoon ? (
              <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-medium text-orange-600 dark:text-orange-400">
                7天内有次数到期
              </span>
            ) : null}
          </div>

          {banked.items.length > 0 ? (
            <div className="flex flex-col gap-1 tabular-nums">
              {banked.items.map((item, idx) => {
                const exp = formatExactDateTime(item.expiresAt);
                const cd = formatChineseCountdown(item.expiresAt, now);
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded bg-background/50 px-2 py-1"
                  >
                    <span>
                      {item.accountLabel ? `${item.accountLabel} · ` : ""}
                      {item.label || `第 ${idx + 1} 次`}（{item.count} 次）
                    </span>
                    <span
                      className={
                        item.isExpiringSoon
                          ? "font-medium text-orange-600 dark:text-orange-400"
                          : "text-muted-foreground"
                      }
                    >
                      {exp ? `到期：${exp}（剩余 ${cd}）` : "到期时间：未提供"}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-muted-foreground/80">当前暂无可用重置次数</div>
          )}
        </div>
      ) : null}

      {forced.length > 0 ? (
        <div className="flex flex-col gap-1 border-t border-border/50 pt-2 tabular-nums">
          <div className="flex items-center gap-1.5 font-medium text-red-600 dark:text-red-400">
            <FlameIcon className="size-3.5 shrink-0" aria-hidden />
            <span>即将到来的强制固定刷新</span>
          </div>
          {forced.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded bg-red-500/10 px-2 py-1"
            >
              <span className="text-foreground">
                {item.note || "强制固定刷新"}
              </span>
              <span className="font-medium text-red-600 dark:text-red-400">
                预计：{formatExactDateTime(item.at)}（剩余 {formatChineseCountdown(item.at, now)}）
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
});
