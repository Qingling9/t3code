import type { LimitPool } from "@t3tools/shared/usageLimits";
import { TicketIcon } from "lucide-react";
import { memo } from "react";

import { Button } from "../components/ui/button";
import { useNowMinute } from "../hooks/useNowMinute";
import { QuotaResetNotices } from "./QuotaResetNotices";
import { useQuotaDotRead, useResetNotices } from "./useQuotaResetAnnouncements";
import {
  bankedFingerprint,
  collectBankedResetCredits,
  quotaCopy,
  formatChineseCountdown,
  formatExactDateTime,
} from "./quotaResetUtils";

export const UsageResetCreditsSummary = memo(function UsageResetCreditsSummary({
  pool,
  now: updatedAt,
}: {
  readonly pool: LimitPool;
  readonly now: number;
}) {
  const now = Math.max(
    Date.parse(`${useNowMinute()}:00.000Z`),
    Math.floor(updatedAt / 60_000) * 60_000,
  );
  const banked = collectBankedResetCredits(pool, now);
  const notices = useResetNotices(pool.driver);
  const creditsRead = useQuotaDotRead(`banked:${pool.driver}`, bankedFingerprint(banked));
  const anyAccountReportsCredits = pool.accounts.some(
    (account) => account.limits.resetCredits !== undefined,
  );
  if (!anyAccountReportsCredits && !notices.hasNotices && !notices.failed) return null;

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
                {quotaCopy.credits}：
                <strong className="font-semibold text-foreground">{banked.totalCount}</strong> 次
              </span>
            </span>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {banked.isExpiringSoon ? (
                <span className="rounded bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground">
                  7天内有次数到期
                </span>
              ) : null}
              {banked.totalCount > 0 && (
                <Button variant="outline" size="micro" onClick={creditsRead.toggle}>
                  {creditsRead.read ? quotaCopy.remind : quotaCopy.markRead}
                </Button>
              )}
            </div>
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
                          ? "font-medium text-warning-foreground"
                          : "text-muted-foreground"
                      }
                    >
                      {exp ? quotaCopy.expiration(exp, cd) : quotaCopy.noExpiry}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-2xs text-muted-foreground/80">{quotaCopy.noCredits}</div>
          )}
        </div>
      ) : null}

      {(notices.hasNotices || notices.failed) && (
        <QuotaResetNotices notices={notices} now={now} detail />
      )}
    </div>
  );
});
