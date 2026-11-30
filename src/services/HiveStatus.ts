import type { CheckinFrequency, EdgeVerdict, Inspection } from "../db/types";
import { latestVerdict, nodeWarnings, pendingAlerts } from "./EdgeVerdicts";
import type { ManualState } from "./HiveMarks";
import type { NodeState } from "./NodeStatus";
import { daysAgo } from "./Seasons";

// One word per hive for its tile (docs/PLAN_COLMENAS_VISUAL.md). It says whether
// somebody has looked lately and whether the node asks for it. It is never a
// judgement of the colony: "Revisada" does not mean healthy.
export type HiveStateKey = "alert" | "stale" | "pending" | "unreviewed" | "reviewed";

export const hiveStateLabels: Record<HiveStateKey, string> = {
  alert: "Alerta",
  stale: "Sin sincronizar",
  pending: "Pendiente",
  unreviewed: "Sin revisar",
  reviewed: "Revisada",
};

export interface HiveReview {
  state: HiveStateKey;
  label: string;
  /** A short second line, only when the word alone would leave the person guessing. */
  line: string | null;
}

/** The latest time somebody looked at the hive: a note, or a node alert they reviewed. */
export function lastReviewAt(
  hiveId: string,
  inspections: Inspection[],
  verdicts: EdgeVerdict[],
): string | null {
  const times = [
    ...inspections.filter((i) => i.hive_id === hiveId).map((i) => i.inspected_at),
    ...verdicts
      .filter((v) => v.hive_id === hiveId && v.review !== null)
      .map((v) => v.reviewed_at ?? ""),
  ].filter(Boolean);
  return times.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

/** The first rule that applies wins. */
export function hiveReview({
  hiveId,
  verdicts,
  inspections,
  frequency,
  node,
  now = new Date(),
  auto = true,
  mark,
}: {
  hiveId: string;
  verdicts: EdgeVerdict[];
  inspections: Inspection[];
  frequency: CheckinFrequency;
  node: NodeState;
  now?: Date;
  /** Off: the person chose each hive's state (HiveMarks.ts). */
  auto?: boolean;
  mark?: ManualState;
}): HiveReview {
  const latest = latestVerdict(verdicts, hiveId);
  const warnings = node.kind === "ok" && latest ? nodeWarnings(latest) : [];
  const nodeLine =
    node.kind === "silent"
      ? "Sin reportar"
      : node.kind === "waiting"
        ? "Esperando al nodo"
        : warnings.length
          ? `Nodo: ${warnings.join(", ")}`
          : null;
  const result = (state: HiveStateKey, line = nodeLine): HiveReview => ({
    state,
    label: hiveStateLabels[state],
    line,
  });
  // Before anything chosen by hand: an alert nobody has attended always shows.
  if (pendingAlerts(verdicts).some((v) => v.hive_id === hiveId)) return result("alert");
  // The node's own news stays on the second line, so a chosen colour hides nothing.
  if (!auto)
    return result(
      mark ?? "unreviewed",
      nodeLine ?? (node.kind === "stale" ? hiveStateLabels.stale : null),
    );
  // A phone that has not synced cannot say how the node is: never green then.
  if (node.kind === "stale") return result("stale");
  if (node.kind === "silent") return result("pending");
  const last = lastReviewAt(hiveId, inspections, verdicts);
  if (!last) return result("unreviewed");
  // Today for a daily reminder; otherwise the last seven days.
  if (daysAgo(last, now) < (frequency === "daily" ? 1 : 7)) return result("reviewed");
  // Without a reminder nothing falls due: an old review just no longer counts.
  return frequency === "off"
    ? result("unreviewed")
    : result("pending", nodeLine ?? "Toca revisarla");
}

const summaryWords: [HiveStateKey, string, string][] = [
  ["alert", "alerta", "alertas"],
  ["pending", "pendiente", "pendientes"],
  ["unreviewed", "sin revisar", "sin revisar"],
  ["reviewed", "revisada", "revisadas"],
  ["stale", "sin sincronizar", "sin sincronizar"],
];

/** "1 alerta · 2 sin revisar": only the states that are there. */
export function hiveSummaryText(states: HiveStateKey[]) {
  return summaryWords
    .map(([key, one, many]) => {
      const n = states.filter((s) => s === key).length;
      return n ? `${n} ${n === 1 ? one : many}` : "";
    })
    .filter(Boolean)
    .join(" · ");
}

/** By name, reading numbers as numbers (2 before 10). Hermes may ignore localeCompare's `numeric`. */
export function compareCodes(a: string, b: string) {
  const parts = (s: string) => s.toLocaleLowerCase("es").match(/\d+|\D+/g) ?? [];
  const left = parts(a),
    right = parts(b);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i]!,
      y = right[i]!;
    const numbers = /^\d/.test(x) && /^\d/.test(y);
    const diff = numbers ? Number(x) - Number(y) : x.localeCompare(y, "es");
    if (diff) return diff;
  }
  return left.length - right.length;
}
