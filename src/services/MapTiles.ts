// The arithmetic of a small slippy map (Web Mercator) drawn from OpenStreetMap's
// tiles, to point at where an apiary is. No map library and no key.
export const TILE_SIZE = 256;
export const MIN_ZOOM = 3;
export const MAX_ZOOM = 18;
/** Where Web Mercator ends. */
const MAX_LATITUDE = 85.0511;

export interface Point {
  latitude: number;
  longitude: number;
}

const worldSize = (zoom: number) => TILE_SIZE * 2 ** zoom;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
export const clampZoom = (zoom: number) => clamp(Math.round(zoom), MIN_ZOOM, MAX_ZOOM);

export function project({ latitude, longitude }: Point, zoom: number) {
  const size = worldSize(zoom);
  const phi = (clamp(latitude, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI) / 180;
  return {
    x: ((longitude + 180) / 360) * size,
    y: ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * size,
  };
}

export function unproject(x: number, y: number, zoom: number): Point {
  const size = worldSize(zoom);
  const longitude = (x / size) * 360 - 180;
  const n = Math.PI * (1 - (2 * y) / size);
  return {
    latitude: clamp((Math.atan(Math.sinh(n)) * 180) / Math.PI, -MAX_LATITUDE, MAX_LATITUDE),
    // Past the date line it comes back on the other side.
    longitude: ((((longitude + 180) % 360) + 360) % 360) - 180,
  };
}

/** The new centre after the finger moved the map by (dx, dy). */
export function pan(center: Point, zoom: number, dx: number, dy: number): Point {
  const at = project(center, zoom);
  return unproject(at.x - dx, at.y - dy, zoom);
}

export interface Tile {
  key: string;
  url: string;
  left: number;
  top: number;
}

export const tileUrl = (zoom: number, x: number, y: number) =>
  `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`;

/**
 * Asked by OpenStreetMap's tile policy: say which app is asking. It carries
 * nothing about the person.
 */
export const TILE_HEADERS = { "User-Agent": "Apisense/0.4.3 (com.apisense.app)" };

/** Only the tiles that cover the view: the tile policy forbids fetching ahead. */
export function visibleTiles(
  center: Point,
  zoom: number,
  width: number,
  height: number,
): Tile[] {
  if (width <= 0 || height <= 0) return [];
  const at = project(center, zoom);
  const left = at.x - width / 2,
    top = at.y - height / 2,
    across = 2 ** zoom;
  const tiles: Tile[] = [];
  for (let ty = Math.floor(top / TILE_SIZE); ty * TILE_SIZE < top + height; ty++) {
    if (ty < 0 || ty >= across) continue;
    for (let tx = Math.floor(left / TILE_SIZE); tx * TILE_SIZE < left + width; tx++) {
      const wrapped = ((tx % across) + across) % across;
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        url: tileUrl(zoom, wrapped, ty),
        left: tx * TILE_SIZE - left,
        top: ty * TILE_SIZE - top,
      });
    }
  }
  return tiles;
}
