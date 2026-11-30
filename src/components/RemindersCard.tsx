import { Linking, View } from "react-native";
import { useEffect, useState } from "react";
import { Button, Card, Label, Segmented, Toggle } from "./ui";
import { useApp } from "../state/AppProvider";
import { useTask } from "../state/useTask";
import { allowNotifications, notificationsAllowed, testReminder } from "../state/reminders";
import { REMINDER_HOURS, reminderSettings, reminderText } from "../services/Reminders";

/** "Notificaciones": reminders to check the hives, and how often. */
export function RemindersCard() {
  const app = useApp(),
    task = useTask();
  const reminder = reminderSettings(app.data.settings);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!reminder.on) return;
    let shown = true;
    void notificationsAllowed()
      .then((allowed) => {
        if (shown) setBlocked(!allowed);
      })
      .catch(() => {});
    return () => {
      shown = false;
    };
  }, [reminder.on]);
  const save = (key: string, value: string) => void task.run(() => app.saveSetting(key, value));
  const turn = (on: boolean) =>
    void task.run(async () => {
      // Android asks the first time; after a "no" only its settings can change it.
      if (on && !(await allowNotifications())) {
        setBlocked(true);
        return;
      }
      setBlocked(false);
      await app.saveSetting("reminder", on ? "1" : "0");
    });
  return (
    <Card style={{ padding: 16, gap: 12 }}>
      <Toggle
        testID="reminders-toggle"
        label="Notificaciones"
        caption={reminder.on ? reminderText(reminder) : "Recordatorios para revisar tus colmenas"}
        value={reminder.on}
        onChange={turn}
      />
      {blocked ? (
        <View style={{ gap: 8 }}>
          <Label tone="warning" size={13}>
            Android tiene bloqueadas las notificaciones de Apisense.
          </Label>
          <Button
            label="Abrir ajustes del teléfono"
            variant="secondary"
            onPress={() => void Linking.openSettings()}
          />
        </View>
      ) : null}
      {reminder.on ? (
        <>
          <Label bold>Frecuencia</Label>
          <Segmented
            value={reminder.frequency}
            onChange={(value) => save("reminderFrequency", value)}
            options={[
              { value: "daily", label: "Cada día" },
              { value: "weekly", label: "Cada semana" },
            ]}
          />
          <Label bold>Hora</Label>
          <Segmented
            value={String(reminder.hour)}
            onChange={(value) => save("reminderHour", value)}
            options={REMINDER_HOURS.map((h) => ({ value: String(h), label: `${h}:00` }))}
          />
          <Button
            testID="reminders-test"
            label="Probar notificación"
            icon="notifications-active"
            variant="secondary"
            onPress={() => void task.run(testReminder)}
          />
          <Label muted size={12}>
            Llegan sin internet; Android puede retrasarlas unos minutos. Las alertas del nodo con la
            app cerrada todavía no están activadas.
          </Label>
        </>
      ) : null}
      {task.message ? <Label accessibilityLiveRegion="polite">{task.message}</Label> : null}
    </Card>
  );
}
