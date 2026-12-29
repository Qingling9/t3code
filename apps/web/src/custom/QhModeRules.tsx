import type { QhRuleAction, QhRuleStatus } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import { useEffect, useState, useRef } from "react";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { useStableCallback } from "../hooks/useStableCallback";

export function useQhRulesNotice() {
  const gt = useGT();
  const last = useRef("");
  const show = useStableCallback((s: QhRuleStatus) => {
    if (!["conflict", "repair", "invalid", "access", "unsafe", "cli"].includes(s.phase)) {
      if (s.phase !== "checking") last.current = "";
      return;
    }
    const key = s.phase + s.available + s.conflicts.join("-");
    if (!s.enabled || last.current === key) return;
    last.current = key;
    toastManager.add({
      type: "error",
      title:
        s.phase === "conflict" ? gt`Local rule changes kept` : gt`Qingling rules need attention`,
      description: gt`Open Instructions & extensions → Qingling mode on this computer to review.`,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The desktop update service owns the subscription and scheduled checks.
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!bridge?.qhModeRules) return;
    let alive = true;
    const cancel = bridge.onQhModeRules?.(show);
    const retry = () => {
      void bridge.qhModeRules?.("retry").catch(() => {});
    };
    window.addEventListener("online", retry);
    void bridge
      .qhModeRules("status")
      .then((s) => {
        if (alive) show(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
      cancel?.();
      window.removeEventListener("online", retry);
    };
  }, [show]);
}

export function QhModeRules() {
  const gt = useGT();
  const [value, set] = useState<QhRuleStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const bridge = window.desktopBridge;
  const run = useStableCallback(async (action: QhRuleAction) => {
    if (!bridge?.qhModeRules || active.current) return;
    active.current = true;
    setPending(true);
    setFailed(false);
    try {
      set(await bridge.qhModeRules(action));
    } catch {
      setFailed(true);
    } finally {
      active.current = false;
      setPending(false);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the host service once on open, then listen for a completed local check.
  useEffect(() => {
    void run("status");
    return bridge?.onQhModeRules?.(set);
  }, [bridge, run]);
  if (!bridge?.qhModeRules) return null;
  const descriptions: Record<QhRuleStatus["phase"], string> = {
    off: gt`Automatic checks are off on this computer.`,
    checking: gt`Checking the private release…`,
    applied: gt`Rules updated. New conversations will use this version.`,
    current: gt`The three local sections match this release.`,
    conflict: gt`Local edits found. Both files were kept. Reconcile these sections with the rule maintainer, then check again.`,
    invalid: gt`The release did not pass validation. Check its version, headings and digests.`,
    unsafe: gt`Could not safely read or update local files. Check the folders and file permissions.`,
    repair: gt`An interrupted update needs review. Check the local qh-mode backups before continuing.`,
    offline: gt`Cannot reach GitHub. Automatic checks retry when the connection returns.`,
    access: gt`GitHub CLI needs read access to the private rules repository. Sign in locally and retry.`,
    cli: gt`Install GitHub CLI and sign in on this computer to check private releases.`,
  };
  const busy = pending || value?.phase === "checking";
  return (
    <section
      className="grid gap-3 rounded-xl border border-border bg-muted/25 p-4"
      data-qh-rules={value?.phase ?? "loading"}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{gt`Rule updates on this computer`}</h3>
        {value?.version && <span className="font-mono text-xs">v{value.version}</span>}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{gt`Separate from the conversation switch. QH reads your private qingling-mode releases with GitHub CLI at startup and every six hours. It backs up the local files before updating the three shared sections. Other settings are preserved.`}</p>
      <div role="status" className="grid gap-1 text-sm">
        {failed
          ? gt`Could not read local update status.`
          : value
            ? descriptions[value.phase]
            : gt`Reading…`}
        {value?.conflicts.map((row) => (
          <div key={row} className="font-medium">
            · {row}
          </div>
        ))}
        {value?.checkedAt && (
          <span className="text-xs text-muted-foreground">
            {gt`Last check`} · {new Date(value.checkedAt).toLocaleString()}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {failed ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run("status")}
          >{gt`Retry`}</Button>
        ) : value?.enabled ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run("check")}
            >{gt`Check rules now`}</Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void run("pause")}
            >{gt`Pause automatic updates`}</Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={!value || busy}
            onClick={() => void run("enable")}
          >{gt`Enable private rule updates`}</Button>
        )}
      </div>
    </section>
  );
}
