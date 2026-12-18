import type { LimitAccount, LimitPool } from "@t3tools/shared/usageLimits";
import { TicketIcon } from "lucide-react";
import { memo } from "react";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function formatExactExpiry(iso: string | undefined, now: number): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const dateText = new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const remaining = ts - now;
  if (remaining <= 0) return `${dateText}（已到期）`;
  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / HOUR_MS);
  const minutes = Math.max(1, Math.floor((remaining % HOUR_MS) / MINUTE_MS));
  const countdown =
    days > 0
      ? hours > 0
        ? `${days}天${hours}小时`
        : `${days}天`
      : hours > 0
        ? `${hours}小时${minutes}分`
        : `${minutes}分钟`;
  return `${dateText}（剩余 ${countdown}）`;
}

function accountDisplayLabel(account: LimitAccount): string {
  return account.displayName || account.email || account.driver;
}

export const UsageResetCreditsSummary = memo(function UsageResetCreditsSummary({
  pool,
  now,
}: {
  readonly pool: LimitPool;
  readonly now: number;
}) {
  const accountsWithCredits = pool.accounts.filter(
    (account) => account.limits.resetCredits !== undefined,
  );
  if (accountsWithCredits.length === 0) return null;

  const showAccountName = pool.accounts.length > 1;

  return (
    <div
      data-ql-reset-credits="1"
      className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground"
    >
      <div className="flex items-center gap-1.5 font-medium text-foreground/85">
        <TicketIcon className="size-3.5 shrink-0" aria-hidden />
        <span>重置次数与到期时间</span>
      </div>
      <div className="flex flex-col gap-1 tabular-nums">
        {accountsWithCredits.map((account) => {
          const credits = account.limits.resetCredits!;
          const prefix = showAccountName ? `${accountDisplayLabel(account)}：` : "";
          if (credits.options && credits.options.length > 0) {
            return credits.options.map((option) => {
              const expiry = formatExactExpiry(option.expiresAt ?? credits.nextExpiresAt, now);
              return (
                <div
                  key={`${account.key}:${option.creditId}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
                >
                  <span>
                    {prefix}
                    {option.label}：剩余{" "}
                    <strong className="font-semibold text-foreground">
                      {option.availableCount}
                    </strong>{" "}
                    次
                  </span>
                  <span className="text-muted-foreground/85">
                    {expiry ? `到期时间：${expiry}` : "到期时间：未提供"}
                  </span>
                </div>
              );
            });
          }
          const expiry = formatExactExpiry(credits.nextExpiresAt, now);
          return (
            <div
              key={account.key}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
            >
              <span>
                {prefix}可用重置次数：
                <strong className="font-semibold text-foreground">
                  {credits.availableCount}
                </strong>{" "}
                次
              </span>
              <span className="text-muted-foreground/85">
                {expiry ? `到期时间：${expiry}` : credits.availableCount > 0 ? "到期时间：未提供" : "暂无待到期次数"}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
