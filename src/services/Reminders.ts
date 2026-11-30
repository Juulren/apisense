// Reminders to check the hives, scheduled on the phone itself: no server, no
// Firebase and no signal needed. Node alerts with the app closed are a different
// thing (services/Push.ts) and need Firebase.
export type ReminderFrequency = "daily" | "weekly";
export const REMINDER_HOURS = [8, 13, 18] as const;
export const REMINDER_ID = "apiary-reminder";
export const REMINDER_CHANNEL = "reminders";
/** Weekly reminders arrive on Monday (the library counts Sunday as 1). */
export const REMINDER_WEEKDAY = 2;

/** The phone settings the reminders use: the app loads only the keys it is told about. */
export const REMINDER_KEYS = ["reminder", "reminderFrequency", "reminderHour"] as const;

export interface ReminderSettings {
  on: boolean;
  frequency: ReminderFrequency;
  hour: (typeof REMINDER_HOURS)[number];
}

/** From the phone's settings; anything missing or odd falls back to a safe value. */
export function reminderSettings(settings: Record<string, string | undefined>): ReminderSettings {
  const hour = Number(settings.reminderHour);
  return {
    on: settings.reminder === "1",
    frequency: settings.reminderFrequency === "daily" ? "daily" : "weekly",
    hour: REMINDER_HOURS.find((h) => h === hour) ?? 8,
  };
}

export function reminderText(r: ReminderSettings) {
  if (!r.on) return "Apagados";
  return `${r.frequency === "daily" ? "Cada día" : "Cada lunes"} a las ${r.hour}:00`;
}
