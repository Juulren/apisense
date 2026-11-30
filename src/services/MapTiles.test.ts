import { describe, expect, it } from "vitest";
import { clampZoom, pan, project, unproject, visibleTiles, TILE_HEADERS } from "./MapTiles";

const merida = { latitude: 20.97, longitude: -89.62 };

describe("the apiary's map", () => {
  it("puts a place in OpenStreetMap's own tile", () => {
    const { x, y } = project({ latitude: 0, longitude: 0 }, 1);
    expect([x, y].map(Math.round)).toEqual([256, 256]);
    const at = project(merida, 12);
    expect([Math.floor(at.x / 256), Math.floor(at.y / 256)]).toEqual([1028, 1803]);
  });
  it("goes there and back", () => {
    const at = project(merida, 15);
    const back = unproject(at.x, at.y, 15);
    expect(back.latitude).toBeCloseTo(merida.latitude, 6);
    expect(back.longitude).toBeCloseTo(merida.longitude, 6);
  });
  it("moves against the finger: dragging the map right looks west", () => {
    const moved = pan(merida, 12, 100, 0);
    expect(moved.longitude).toBeLessThan(merida.longitude);
    expect(moved.latitude).toBeCloseTo(merida.latitude, 6);
    // Dragging it down looks north.
    expect(pan(merida, 12, 0, 100).latitude).toBeGreaterThan(merida.latitude);
  });
  it("stays on the world: it wraps east-west and stops at the poles", () => {
    expect(pan({ latitude: 0, longitude: 179.9 }, 3, -100, 0).longitude).toBeLessThan(0);
    expect(pan({ latitude: 84, longitude: 0 }, 3, 0, 5000).latitude).toBeCloseTo(85.0511, 4);
    expect([clampZoom(1), clampZoom(25), clampZoom(12.4)]).toEqual([3, 18, 12]);
  });
  it("asks only for the tiles on view, which cover all of it", () => {
    const tiles = visibleTiles(merida, 12, 320, 260);
    expect(tiles.length).toBeGreaterThanOrEqual(2);
    expect(tiles.length).toBeLessThanOrEqual(9);
    expect(Math.min(...tiles.map((t) => t.left))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((t) => t.left + 256))).toBeGreaterThanOrEqual(320);
    expect(Math.min(...tiles.map((t) => t.top))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((t) => t.top + 256))).toBeGreaterThanOrEqual(260);
    for (const t of tiles) expect(t.url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/12\/\d+\/\d+\.png$/);
    expect(visibleTiles(merida, 12, 0, 260)).toEqual([]);
  });
  it("never asks for a tile outside the world", () => {
    for (const t of visibleTiles({ latitude: 85, longitude: 179.99 }, 3, 320, 260)) {
      const [x, y] = t.url.match(/(\d+)\/(\d+)\.png$/)!.slice(1).map(Number);
      expect(x).toBeLessThan(8);
      expect(y).toBeLessThan(8);
    }
  });
  it("names the app to the tile server and nothing about the person", () => {
    expect(TILE_HEADERS["User-Agent"]).toMatch(/^Apisense\//);
    expect(TILE_HEADERS["User-Agent"]).not.toContain("@");
  });
});
