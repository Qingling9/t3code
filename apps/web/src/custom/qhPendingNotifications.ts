import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
} from "../hooks/useLocalStorage";

// Keep QH's additional choice local. Older T3 clients only understand the four upstream modes.
const key = "qh.notifyPending.v1";
// An absent preference used to default to pending. Keep both explicit choices on upgrade.
const preference = Schema.NullOr(Schema.Boolean);
export type QhNotificationMode = ClientSettings["notificationMode"] | "pending";

export function supportsPendingNotifications() {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  return !!bridge?.canShowNotificationBanner && bridge.getClientPlatform() === "win32";
}

export function effectiveNotificationMode(
  mode: ClientSettings["notificationMode"],
  enabled = readLocalStorageValue(key, null, preference),
): QhNotificationMode {
  if (mode !== "off" || !supportsPendingNotifications()) return mode;
  if (enabled === null) return "notifications";
  return enabled ? "pending" : "off";
}

export function subscribePendingNotifications(listener: () => void) {
  return subscribeLocalStorageKey(key, listener);
}

export function usePendingNotifications() {
  return useLocalStorage(key, null, preference);
}
