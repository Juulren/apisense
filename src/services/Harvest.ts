import { monthLong, monthShort } from "./Seasons";

// The apiary's harvest months, marked by the beekeeper. They live inside the
// apiary's season record (seasons_json) as an extra "harvest" list: no new
// column, and older versions of the app simply ignore it.

/** Months 0-11, sorted and without repeats; anything else is dropped. */
export function cleanHarvest(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((m): m is number => Number.isInteger(m) && m >= 0 && m <= 11))].sort(
    (a, b) => a - b,
  );
}

export function parseHarvest(seasonsJson: string | null | undefined): number[] {
  if (!seasonsJson) return [];
  try {
    return cleanHarvest((JSON.parse(seasonsJson) as { harvest?: unknown } | null)?.harvest);
  } catch {
    return [];
  }
}

/** "mar–may, oct": runs of months, one that crosses the new year kept whole ("nov–ene"). */
export function harvestRanges(months: number[]) {
  const list = cleanHarvest(months);
  if (!list.length) return "";
  if (list.length === 12) return "todo el año";
  const marked = new Set(list);
  // A run starts where the month before is not marked.
  return list
    .filter((m) => !marked.has((m + 11) % 12))
    .map((start) => {
      let end = start;
      while (marked.has((end + 1) % 12)) end = (end + 1) % 12;
      const name = (m: number) => monthShort[m]!.toLowerCase();
      return end === start ? name(start) : `${name(start)}–${name(end)}`;
    })
    .join(", ");
}

/** Where today stands against the marked months; null when none is marked. */
export function harvestStatus(months: number[], today = new Date()) {
  const list = cleanHarvest(months);
  if (!list.length) return null;
  const month = today.getMonth();
  const now = list.includes(month);
  const ranges = harvestRanges(list);
  if (now) return { now, text: `Temporada de cosecha (${ranges})` };
  let ahead = 1;
  while (!list.includes((month + ahead) % 12)) ahead++;
  const next = monthLong[(month + ahead) % 12];
  return {
    now,
    text: ahead === 1 ? `Cosecha desde ${next}, el próximo mes` : `Próxima cosecha: ${next} (${ranges})`,
  };
}
