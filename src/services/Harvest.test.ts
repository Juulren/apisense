import { describe, expect, it } from "vitest";
import { harvestRanges, harvestStatus, parseHarvest } from "./Harvest";
import { calendarFor, parseCalendar, serializeCalendar } from "./Seasons";

const none = () => Array.from({ length: 12 }, () => null);

describe("the apiary's harvest months", () => {
  it("travels inside the season record without changing the calendar in it", () => {
    const stored = serializeCalendar(none(), [4, 2, 3, 3]);
    expect(parseHarvest(stored)).toEqual([2, 3, 4]);
    expect(parseCalendar(stored)).toEqual(none());
    // Harvest months alone do not count as the beekeeper's own calendar.
    expect(calendarFor({ region_preset: "yucatan", seasons_json: stored }).source).toBe("regional");
    expect(serializeCalendar(none())).not.toContain("harvest");
  });
  it("reads nothing from a missing, damaged or odd record", () => {
    for (const value of [null, undefined, "", "{bad", "null", '{"harvest":"marzo"}', '{"harvest":[12,-1,1.5,"2"]}'])
      expect(parseHarvest(value as string | null)).toEqual([]);
  });
  it("writes runs of months, also across the new year", () => {
    expect(harvestRanges([2, 3, 4, 9])).toBe("mar–may, oct");
    expect(harvestRanges([10, 11, 0])).toBe("nov–ene");
    expect(harvestRanges([...Array(12).keys()])).toBe("todo el año");
    expect(harvestRanges([])).toBe("");
  });
  it("says whether today is harvest time and when the next one starts", () => {
    const november = new Date(2026, 10, 29);
    expect(harvestStatus([], november)).toBeNull();
    expect(harvestStatus([10, 11], november)).toEqual({ now: true, text: "Temporada de cosecha (nov–dic)" });
    expect(harvestStatus([11], november)).toEqual({ now: false, text: "Cosecha desde diciembre, el próximo mes" });
    expect(harvestStatus([2, 3, 4], november)).toEqual({ now: false, text: "Próxima cosecha: marzo (mar–may)" });
  });
});
