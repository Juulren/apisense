import { describe, expect, it } from "vitest";
import { REMINDER_KEYS, reminderSettings, reminderText } from "./Reminders";

describe("reminders on the phone", () => {
  it("are off until turned on, weekly at 8 by default", () => {
    expect(reminderSettings({})).toEqual({ on: false, frequency: "weekly", hour: 8 });
    expect(reminderText(reminderSettings({}))).toBe("Apagados");
  });
  // The app reads from the phone only the keys it lists: one left out would be saved and never read.
  it("read nothing but the keys the app loads", () => {
    const asked = new Set<string>();
    reminderSettings(new Proxy({}, { get: (_t, key) => (asked.add(String(key)), undefined) }));
    expect([...asked].sort()).toEqual([...REMINDER_KEYS].sort());
  });
  it("keep what was chosen and ignore odd values", () => {
    const chosen = reminderSettings({ reminder: "1", reminderFrequency: "daily", reminderHour: "18" });
    expect(chosen).toEqual({ on: true, frequency: "daily", hour: 18 });
    expect(reminderText(chosen)).toBe("Cada día a las 18:00");
    expect(reminderSettings({ reminder: "yes", reminderFrequency: "hourly", reminderHour: "3" })).toEqual({
      on: false,
      frequency: "weekly",
      hour: 8,
    });
    expect(reminderText(reminderSettings({ reminder: "1" }))).toBe("Cada lunes a las 8:00");
  });
});
