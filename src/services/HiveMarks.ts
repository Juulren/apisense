// "Estado automático" off: the person says where each hive stands. It is kept on
// this phone only (app_settings), as one value for all hives. One rule is never
// theirs to change: a node alert nobody has attended always shows (HiveStatus.ts).
import type { Repository } from "../db/Repository";
import type { EdgeVerdict, Hive } from "../db/types";
import { reviewEpisode } from "./AlertEpisodes";
import { pendingAlerts } from "./EdgeVerdicts";
import type { hivesNeedingAttention } from "./NodeStatus";

export const AUTO_STATUS_KEY = "auto_status";
export const HIVE_MARKS_KEY = "hive_marks";
/** The app loads only the setting keys it lists (AppProvider.refresh). */
export const STATUS_KEYS = [AUTO_STATUS_KEY, HIVE_MARKS_KEY] as const;

export const manualStates = ["reviewed", "pending", "alert", "unreviewed"] as const;
export type ManualState = (typeof manualStates)[number];
export type HiveMarks = Partial<Record<string, ManualState>>;

export function parseMarks(raw: string | undefined): HiveMarks {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, state]) =>
        (manualStates as readonly unknown[]).includes(state),
      ),
    ) as HiveMarks;
  } catch {
    return {};
  }
}

/** Automatic unless the person turned it off. */
export function hiveStatusSettings(settings: Record<string, string | undefined>) {
  return {
    auto: settings[AUTO_STATUS_KEY] !== "0",
    marks: parseMarks(settings[HIVE_MARKS_KEY]),
  };
}

/**
 * Sets one hive by hand, in one touch. Any state but "alert" also attends the
 * hive's pending node alerts (as seen, which does sync): otherwise they would
 * keep it red. An alert that arrives later is new and turns it red again.
 */
export async function setHiveMark(
  repo: Repository,
  verdicts: EdgeVerdict[],
  hiveId: string,
  state: ManualState,
  now = new Date(),
) {
  if (state !== "alert") {
    const ids = pendingAlerts(verdicts)
      .filter((v) => v.hive_id === hiveId)
      .map((v) => v.id);
    if (ids.length) await reviewEpisode(repo, ids, "seen", "", now);
  }
  const marks = parseMarks(await repo.setting(HIVE_MARKS_KEY));
  await repo.setSetting(HIVE_MARKS_KEY, JSON.stringify({ ...marks, [hiveId]: state }));
}

type Attention = ReturnType<typeof hivesNeedingAttention>;

/**
 * The home screen's list with the hives marked "Alerta" by hand in front, each
 * once. With the automatic state on there are no marks to add.
 */
export function withMarkedAlerts(
  rows: Attention,
  hives: Hive[],
  status: { auto: boolean; marks: HiveMarks },
): (Attention[number] & { marked?: boolean })[] {
  if (status.auto) return rows;
  const marked = hives
    .filter((h) => status.marks[h.id] === "alert")
    // A node alert already says more (since when): its row stays as it is.
    .filter((h) => !rows.some((r) => r.hive.id === h.id && r.status.label === "Alerta"))
    .map((hive) => ({
      hive,
      marked: true,
      status: { label: "Alerta", tone: "amber" as const, detail: "La marcaste tú", stable: false },
    }));
  return [...marked, ...rows.filter((r) => !marked.some((m) => m.hive.id === r.hive.id))];
}
