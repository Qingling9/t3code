import { Button } from "../components/ui/button";
import {
  quotaCopy,
  formatChineseCountdown,
  formatExactDateTime,
  resetTypeLabel,
  type QuotaResetAnnouncement,
} from "./quotaResetUtils";
import type { useResetNotices } from "./useQuotaResetAnnouncements";

function Notice({
  title,
  item,
  now,
}: {
  readonly title: string;
  readonly item: NonNullable<
    QuotaResetAnnouncement["scheduledReset" | "activeWatch" | "latestReset"]
  >;
  readonly now: number;
}) {
  const scheduled = "scheduledFor" in item ? Date.parse(item.scheduledFor) : null;
  const at = scheduled ?? Date.parse(item.announcedAt);
  const time = formatExactDateTime(at, "Asia/Shanghai");
  return (
    <div className="flex flex-col gap-1 rounded-md bg-muted/50 px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
        {title}
        {"resetType" in item && (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-3xs">
            {resetTypeLabel(item.resetType)}
          </span>
        )}
      </div>
      <div className="tabular-nums">
        {time ? quotaCopy.beijing(time) : quotaCopy.pending}
        {scheduled !== null && time && (
          <span className="ms-1 font-medium text-destructive-foreground">
            {scheduled > now
              ? quotaCopy.remaining(formatChineseCountdown(scheduled, now))
              : quotaCopy.reached}
          </span>
        )}
      </div>
      {item.text && <p className="line-clamp-3 wrap-anywhere">{item.text}</p>}
      <div className="flex items-center justify-between gap-2">
        <span className="truncate">{item.author}</span>
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 text-primary hover:underline"
        >
          {quotaCopy.original}
        </a>
      </div>
    </div>
  );
}

export function QuotaResetNotices({
  notices,
  now,
  detail = false,
}: {
  readonly notices: ReturnType<typeof useResetNotices>;
  readonly now: number;
  readonly detail?: boolean;
}) {
  const { announcement, forced, red, failed, refresh, loading } = notices;
  return (
    <div className="flex flex-col gap-1.5 text-xs whitespace-normal text-muted-foreground">
      {detail && (
        <div className="flex items-center gap-2">
          <span className="font-medium text-foreground">{quotaCopy.notices}</span>
          {notices.hasNotices && (
            <span
              className={
                !notices.hasPending || red.read
                  ? "rounded bg-muted px-1.5"
                  : "rounded bg-destructive/10 px-1.5 text-destructive-foreground"
              }
            >
              {!notices.hasPending || red.read ? quotaCopy.read : quotaCopy.unread}
            </span>
          )}
        </div>
      )}
      {announcement?.scheduledReset && (
        <Notice title={quotaCopy.scheduled} item={announcement.scheduledReset} now={now} />
      )}
      {announcement?.activeWatch && (
        <Notice title={quotaCopy.watch} item={announcement.activeWatch} now={now} />
      )}
      {detail && announcement?.latestReset && (
        <Notice title={quotaCopy.latest} item={announcement.latestReset} now={now} />
      )}
      {forced.length > 0 && (
        <div className="flex flex-col gap-1 tabular-nums">
          <span className="font-medium text-destructive-foreground">{quotaCopy.forced}</span>
          {forced.map((item) => (
            <div key={item.id} className="rounded-md bg-destructive/10 px-2 py-1.5">
              {item.note && <div className="wrap-anywhere text-foreground">{item.note}</div>}
              {quotaCopy.expected(formatExactDateTime(item.at))}{" "}
              {item.at > now
                ? quotaCopy.remaining(formatChineseCountdown(item.at, now))
                : quotaCopy.reached}
            </div>
          ))}
        </div>
      )}
      {failed && <span role="status">{quotaCopy.unavailable}</span>}
      {announcement && (
        <a
          href={announcement.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start text-2xs hover:underline"
        >
          {quotaCopy.attribution} · {new URL(announcement.sourceUrl).hostname}
        </a>
      )}
      <div className="flex items-center justify-end gap-1.5">
        {(!detail || failed) && (
          <Button size="micro" variant="outline" disabled={loading} onClick={() => void refresh()}>
            {loading ? quotaCopy.refreshing : quotaCopy.refresh}
          </Button>
        )}
        {notices.hasPending && (
          <Button size="micro" variant={detail ? "outline" : "default"} onClick={red.toggle}>
            {red.read ? quotaCopy.remind : quotaCopy.markRead}
          </Button>
        )}
      </div>
    </div>
  );
}
