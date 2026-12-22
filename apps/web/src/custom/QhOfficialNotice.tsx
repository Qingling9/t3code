import { Link } from "@tanstack/react-router";
import { isQhVersion } from "@t3tools/shared/cliRelease";
import { t3VersionForComparison } from "./qhVersion";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { BellIcon, XIcon } from "lucide-react";
import { useEffect } from "react";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { latestOfficialTag } from "./qhAlignment";

const releaseKey = "qh.officialRelease.v1";
const preferenceKey = "qh.notifyOfficialRelease";
const releaseSchema = Schema.Struct({
  tag: Schema.NullOr(Schema.String),
  checkedAt: Schema.Number,
  failedAt: Schema.Number,
});
type Release = typeof releaseSchema.Type;
const empty: Release = { tag: null, checkedAt: 0, failedAt: 0 };
const normalDelay = 6 * 60 * 60_000;
const retryDelay = 30 * 60_000;
let pending: Promise<void> | undefined;

export function useOfficialRelease() {
  const [release] = useLocalStorage(releaseKey, empty, releaseSchema);
  const [enabled, setEnabled] = useLocalStorage(preferenceKey, true, Schema.Boolean);
  const tag = release.tag && /^v\d+\.\d+\.\d+$/.test(release.tag) ? release.tag : null;
  return { ...release, tag, enabled, setEnabled };
}

// Manual and background checks share one request. A failed refresh must not erase an unread release.
export function refreshOfficialRelease() {
  pending ??= latestOfficialTag()
    .then((tag) => {
      const now = Date.now();
      writeLocalStorageValue(
        releaseKey,
        (last) => (tag ? { tag, checkedAt: now, failedAt: 0 } : { ...last, failedAt: now }),
        empty,
        releaseSchema,
        { keepRejected: true },
      );
    })
    .finally(() => {
      pending = undefined;
    });
  return pending;
}

function watchReleases() {
  let timer: number;
  const check = () => {
    window.clearTimeout(timer);
    const { checkedAt, failedAt } = readLocalStorageValue(releaseKey, empty, releaseSchema);
    const delay = failedAt ? retryDelay : normalDelay;
    const elapsed = Date.now() - (failedAt || checkedAt);
    if (elapsed >= 0 && elapsed < delay && (failedAt || checkedAt)) {
      timer = window.setTimeout(check, delay - elapsed);
    } else {
      // A successful write reschedules via the shared cache, including manual checks.
      timer = window.setTimeout(check, retryDelay);
      void refreshOfficialRelease();
    }
  };
  const unsubscribe = subscribeLocalStorageKey(releaseKey, check);
  check();
  window.addEventListener("focus", check);
  window.addEventListener("online", check);
  return () => {
    unsubscribe();
    window.clearTimeout(timer);
    window.removeEventListener("focus", check);
    window.removeEventListener("online", check);
  };
}

export function QhOfficialNotice({ version }: { readonly version: string }) {
  const gt = useGT();
  const { tag, enabled } = useOfficialRelease();
  const [dismissed, dismiss] = useLocalStorage("qh.dismissedOfficialRelease", "", Schema.String);
  const active = enabled && isQhVersion(version);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own the timer and resume listeners only while reminders are enabled.
  useEffect(() => (active ? watchReleases() : undefined), [active]);
  if (
    !active ||
    !tag ||
    tag === dismissed ||
    compareSemverVersions(tag, t3VersionForComparison(version)) <= 0
  ) {
    return null;
  }
  return (
    <div
      role="status"
      className="flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1.5 text-xs"
    >
      <Link
        to="/settings/qh"
        className="flex min-w-0 flex-1 items-center gap-2 rounded hover:underline"
      >
        <BellIcon className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 wrap-anywhere">
          <span className="block font-medium">{gt`T3 官方 ${{ tag }} 已发布`}</span>
          <span className="text-muted-foreground">{gt`请找 Codex 适配青凌`}</span>
        </span>
      </Link>
      <SharedTooltipTrigger
        label={gt`不再提醒此版本`}
        render={
          <button
            type="button"
            aria-label={gt`不再提醒此版本`}
            className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => dismiss(tag)}
          >
            <XIcon className="size-3.5" aria-hidden />
          </button>
        }
      />
    </div>
  );
}
