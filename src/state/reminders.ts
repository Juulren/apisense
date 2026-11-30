import { Platform } from "react-native";
import { foregroundBehaviour } from "../services/Push";
import {
  REMINDER_CHANNEL,
  REMINDER_ID,
  REMINDER_WEEKDAY,
  type ReminderSettings,
} from "../services/Reminders";

// The library is loaded only when it is needed.
const library = () => import("expo-notifications");

async function prepare() {
  const Notifications = await library();
  // Also shown while the app is open, so that a test can be seen.
  Notifications.setNotificationHandler({
    handleNotification: async (n) =>
      foregroundBehaviour(n.request.content.data),
  });
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
      name: "Recordatorios",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  return Notifications;
}

const content = {
  title: "Apisense",
  // Nothing about the account or its hives: this can show on a locked screen.
  body: "Toca revisar tus colmenas.",
  data: { kind: "reminder" },
};

/** Whether Android lets the app show notifications now; asks nothing. */
export async function notificationsAllowed() {
  return (await (await library()).getPermissionsAsync()).granted;
}

/** Asks Android for permission if it is still missing. True when notifications may be shown. */
export async function allowNotifications() {
  const Notifications = await prepare();
  if ((await Notifications.getPermissionsAsync()).granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

export async function cancelReminder() {
  const Notifications = await library();
  await Notifications.cancelScheduledNotificationAsync(REMINDER_ID);
}

/** Replaces whatever was scheduled with what the settings say. Never asks for permission. */
export async function scheduleReminder(r: ReminderSettings) {
  await cancelReminder();
  if (!r.on) return;
  const Notifications = await prepare();
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  const { DAILY, WEEKLY } = Notifications.SchedulableTriggerInputTypes;
  await Notifications.scheduleNotificationAsync({
    identifier: REMINDER_ID,
    content,
    trigger:
      r.frequency === "daily"
        ? { type: DAILY, hour: r.hour, minute: 0, channelId: REMINDER_CHANNEL }
        : { type: WEEKLY, weekday: REMINDER_WEEKDAY, hour: r.hour, minute: 0, channelId: REMINDER_CHANNEL },
  });
}

/** One reminder right now, to see how it looks. */
export async function testReminder() {
  const Notifications = await prepare();
  await Notifications.scheduleNotificationAsync({
    content,
    trigger: { channelId: REMINDER_CHANNEL },
  });
}
