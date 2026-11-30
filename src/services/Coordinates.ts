// Coordinates in a single field, as they come when copied from a map: latitude
// first, then longitude.

export const COORDINATES_EXAMPLE = "20.388, -89.323";
export const COORDINATES_PROBLEM = `No entendí las coordenadas. Pégalas así: ${COORDINATES_EXAMPLE}`;

const inRange = (latitude: number, longitude: number) =>
  Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;

// Degrees, minutes and seconds, as a Google Maps place shows them: 20°58'02.5"N
const DMS = String.raw`(\d{1,3})\s*°\s*(\d{1,2})\s*['’′]\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:["”″]|'')\s*`;
const DMS_PAIR = new RegExp(`^${DMS}([NS])[\\s,;]+${DMS}([EOW])$`, "i");

const fromDms = (degrees: string, minutes: string, seconds: string, side: string) => {
  const [m, s] = [Number(minutes), Number(seconds.replace(",", "."))];
  if (m >= 60 || s >= 60) return NaN;
  // South and west (O in Spanish) are negative.
  const sign = /[SWO]/i.test(side) ? -1 : 1;
  return sign * (Number(degrees) + m / 60 + s / 3600);
};

/** The point written in one text, or null when it is not a complete, possible one. */
export function parseCoordinates(text: string) {
  const clean = text
    .replace(/[−–]/g, "-")
    .replace(/[()[\]]/g, " ")
    .trim();
  const dms = DMS_PAIR.exec(clean);
  if (dms)
    return inRange(
      fromDms(dms[1]!, dms[2]!, dms[3]!, dms[4]!),
      fromDms(dms[5]!, dms[6]!, dms[7]!, dms[8]!),
    );
  // With decimal commas ("20,388 -89,323") they are told apart by a space or ";".
  const pair =
    /^([+-]?\d+,\d+)(?:\s*;\s*|,?\s+)([+-]?\d+,\d+)$/.exec(clean) ??
    /^([+-]?\d+(?:\.\d+)?)(?:\s*[,;]\s*|\s+)([+-]?\d+(?:\.\d+)?)$/.exec(clean);
  if (!pair) return null;
  return inRange(
    Number(pair[1]!.replace(",", ".")),
    Number(pair[2]!.replace(",", ".")),
  );
}

/** How the app writes a point back into the field: three decimals, about 100 m. */
export const coordinatesText = (latitude: number, longitude: number) =>
  `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;
