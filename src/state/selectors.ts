import type { AudioSample } from "../db/types";
export const hiveReadings = (samples: AudioSample[], hiveId: string) =>
  samples
    .filter((s) => s.hive_id === hiveId && !s.deleted_at)
    .sort(
      (a, b) =>
        b.recorded_at.localeCompare(a.recorded_at) || b.id.localeCompare(a.id),
    );
export const selectedReading = (
  samples: AudioSample[],
  hiveId: string,
  sampleId?: string,
) =>
  sampleId
    ? hiveReadings(samples, hiveId).find((s) => s.id === sampleId)
    : hiveReadings(samples, hiveId)[0];
export const dateLabel = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
export function parseTags(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

/** Records of removed hives stay in the database (and in sync) but are never shown. */
export const onlyLiveHives = <T extends { hive_id: string }>(
  hives: { id: string }[],
  rows: T[],
) => {
  const live = new Set(hives.map((h) => h.id));
  return rows.filter((row) => live.has(row.hive_id));
};
