import { describe, expect, it } from "vitest";
import { coordinatesText, parseCoordinates } from "./Coordinates";

const mani = { latitude: 20.388012, longitude: -89.323456 };

describe("coordinates in one field", () => {
  it("takes what Google Maps copies", () => {
    expect(parseCoordinates("20.388012, -89.323456")).toEqual(mani);
    expect(parseCoordinates("  20.388012,-89.323456\n")).toEqual(mani);
    expect(parseCoordinates("(20.388012, -89.323456)")).toEqual(mani);
    expect(parseCoordinates("20.388012 −89.323456")).toEqual(mani);
    expect(parseCoordinates("20.388012; -89.323456")).toEqual(mani);
    expect(parseCoordinates("20, -89")).toEqual({ latitude: 20, longitude: -89 });
  });
  it("takes degrees, minutes and seconds too", () => {
    for (const text of [
      `20°23'16.8"N 89°19'24.4"W`,
      `20° 23′ 16,8″ N, 89° 19′ 24,4″ O`,
    ]) {
      const point = parseCoordinates(text)!;
      expect(point.latitude).toBeCloseTo(20.388, 4);
      expect(point.longitude).toBeCloseTo(-89.32344, 4);
    }
    expect(parseCoordinates(`33°30'00"S 70°30'00"E`)).toEqual({ latitude: -33.5, longitude: 70.5 });
  });
  it("takes decimal commas when the two can be told apart", () => {
    for (const text of ["20,388012 -89,323456", "20,388012; -89,323456", "20,388012, -89,323456"])
      expect(parseCoordinates(text)).toEqual(mani);
  });
  it("refuses what is incomplete, impossible or something else", () => {
    for (const text of [
      "",
      "20.388",
      "20.388,",
      "20.388, -",
      "20,388",
      "91, 10",
      "10, 181",
      "-89.323456, 200",
      "20.388, -89.323, 4",
      "https://maps.app.goo.gl/abc",
      "Maní, Yucatán",
      `20°75'00"N 89°00'00"W`,
    ])
      expect(parseCoordinates(text)).toBeNull();
  });
  it("writes a point back with three decimals", () => {
    expect(coordinatesText(mani.latitude, mani.longitude)).toBe("20.388, -89.323");
    expect(parseCoordinates(coordinatesText(20.32, -89.414))).toEqual({
      latitude: 20.32,
      longitude: -89.414,
    });
  });
});
