import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  effectiveNotificationMode,
  supportsPendingNotifications,
  usePendingNotifications,
  type QhNotificationMode,
} from "../../custom/qhPendingNotifications";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  hasDesktopNotifications,
  hasNotificationSound,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/**
 * The thread notification setting for any row that edits it. `setMode` asks for permission first
 * and leaves the setting alone when it is refused, with the reason in `permissionMessage`.
 */
export function useNotificationMode() {
  const gt = useGT();
  const [pendingEnabled, setPendingEnabled] = usePendingNotifications();
  const supportsPending = supportsPendingNotifications();
  const mode = effectiveNotificationMode(
    useScopedSettings((settings) => settings.notificationMode),
    pendingEnabled,
  );
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const setMode = async (value: QhNotificationMode) => {
    if (value === "pending" && !supportsPending) return;
    setPermissionMessage(null);
    if (hasNotificationSound(value)) unlockNotificationAudio();
    if (hasDesktopNotifications(value)) {
      if (typeof Notification === "undefined" || !window.isSecureContext) {
        setPermissionMessage(
          gt`Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.`,
        );
        return;
      }
      setRequesting(true);
      const permission = await settlePromise(() => Notification.requestPermission());
      setRequesting(false);
      if (permission._tag === "Failure") {
        setPermissionMessage(
          gt`Notifications are unavailable in this browser. Sound only is still available.`,
        );
        return;
      }
      if (permission.value !== "granted") {
        setPermissionMessage(
          gt`Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.`,
        );
        return;
      }
    }
    if (supportsPending && (value === "off" || value === "pending")) {
      setPendingEnabled(value === "pending");
    }
    updateSettings({ notificationMode: value === "pending" ? "off" : value });
  };

  return { mode, supportsPending, setMode, requesting, permissionMessage };
}
