import { useGT, useMessages } from "gt-react";

import { NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useNotificationMode } from "./useNotificationMode";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { mode, supportsPending, setMode, requesting, permissionMessage } = useNotificationMode();

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        (supportsPending && mode === "notifications"
          ? gt`When you are away from a chat, get silent alerts for its results, failures, questions and approvals. Full screen delays banners. Automatic tasks do not alert separately.`
          : mode === "pending"
            ? gt`Silent alerts when a thread needs you. Full screen hides banners. The taskbar count stays until you respond.`
            : gt`System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while T3 Code is open.`)
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              !(value === "pending" && supportsPending) &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            await setMode(value);
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Thread notifications`}>
            <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS)
              .filter(([value]) => supportsPending || value !== "pending")
              .map(([value, label]) => (
                <SelectItem key={value} hideIndicator value={value}>
                  {m(label)}
                </SelectItem>
              ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
