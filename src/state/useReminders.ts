import { useEffect } from "react";
import { reminderSettings } from "../services/Reminders";
import { useApp } from "./AppProvider";
import { cancelReminder, scheduleReminder } from "./reminders";

/**
 * Keeps the phone's schedule equal to the open account's settings, and drops it
 * when no account is open.
 */
export function useReminderSchedule() {
  const { workspace, busy, data } = useApp();
  const open = Boolean(workspace);
  const { on, frequency, hour } = reminderSettings(data.settings);
  useEffect(() => {
    // `busy` lasts until the account's settings are loaded: nothing is touched before.
    if (busy) return;
    const task = open ? scheduleReminder({ on, frequency, hour }) : cancelReminder();
    // A convenience: a phone that cannot schedule keeps working.
    task.catch(() => {});
  }, [busy, open, on, frequency, hour]);
}
