import { describe, expect, it } from "vitest";
import type { EdgeVerdict, Inspection } from "../db/types";
import { compareCodes, hiveReview, hiveSummaryText, lastReviewAt } from "./HiveStatus";
import type { NodeState } from "./NodeStatus";

// Local noon, so "today" and "seven days" do not depend on the machine's time zone.
const NOW = new Date(2026, 10, 20, 12, 0, 0);
const daysBefore = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const note = (n: number, hive_id = "h1") => ({ hive_id, inspected_at: daysBefore(n) }) as Inspection;
let id = 0;
const verdict = (extra: Partial<EdgeVerdict> = {}) =>
  ({
    id: `v${++id}`,
    hive_id: "h1",
    recorded_at: daysBefore(0),
    source: "lora",
    class_map_version: 1,
    class_code: 0,
    confidence: 0.6,
    flags: 0,
    review: null,
    reviewed_at: null,
    temperature_c: null,
    battery_v: null,
    ...extra,
  }) as EdgeVerdict;
const ok: NodeState = { kind: "ok", lastAt: daysBefore(0) };
const none: NodeState = { kind: "none" };
const review = (
  extra: Partial<Parameters<typeof hiveReview>[0]> = {},
) => hiveReview({ hiveId: "h1", verdicts: [], inspections: [], frequency: "weekly", node: none, now: NOW, ...extra });

describe("a hive's tile", () => {
  it("puts an unreviewed node alert first, over notes, a silent node or no sync", () => {
    const alert = verdict({ class_code: 1 });
    for (const node of [ok, { kind: "stale" }, { kind: "silent", lastAt: null, hours: null }] as NodeState[])
      expect(review({ verdicts: [alert], inspections: [note(0)], node }).state).toBe("alert");
    expect(review({ verdicts: [verdict({ class_code: 1, hive_id: "h2" })] }).state).toBe("unreviewed");
  });
  it("never shows green while the phone has not synced", () => {
    expect(review({ inspections: [note(0)], node: { kind: "stale" } })).toMatchObject({
      state: "stale",
      label: "Sin sincronizar",
    });
  });
  it("is pending when the node stopped reporting, and says so", () => {
    expect(
      review({ inspections: [note(0)], node: { kind: "silent", lastAt: daysBefore(1), hours: 24 } }),
    ).toMatchObject({ state: "pending", line: "Sin reportar" });
  });
  it("is gray until somebody writes a note or reviews an alert", () => {
    expect(review({ node: { kind: "waiting" } })).toMatchObject({ state: "unreviewed", line: "Esperando al nodo" });
    expect(review({ verdicts: [verdict()], node: ok }).state).toBe("unreviewed");
    expect(
      review({ verdicts: [verdict({ class_code: 1, review: "seen", reviewed_at: daysBefore(1) })], node: ok }),
    ).toMatchObject({ state: "reviewed", label: "Revisada" });
  });
  it("follows the apiary's reminder", () => {
    expect(review({ inspections: [note(6)] }).state).toBe("reviewed");
    expect(review({ inspections: [note(7)] })).toMatchObject({ state: "pending", line: "Toca revisarla" });
    expect(review({ inspections: [note(0)], frequency: "daily" }).state).toBe("reviewed");
    expect(review({ inspections: [note(1)], frequency: "daily" }).state).toBe("pending");
    expect(review({ inspections: [note(6)], frequency: "off" }).state).toBe("reviewed");
    expect(review({ inspections: [note(30)], frequency: "off" }).state).toBe("unreviewed");
  });
  it("takes the latest of notes and alert reviews, only this hive's", () => {
    const old = verdict({ class_code: 1, review: "seen", reviewed_at: daysBefore(9) });
    expect(lastReviewAt("h1", [note(8), note(1, "h2")], [old])).toBe(daysBefore(8));
    expect(lastReviewAt("h1", [], [])).toBeNull();
  });
  it("adds the node's own warning without changing the state", () => {
    expect(review({ verdicts: [verdict({ flags: 2 })], node: ok, inspections: [note(0)] })).toMatchObject({
      state: "reviewed",
      line: "Nodo: falla del micrófono",
    });
  });
  it("counts only the states that are there and orders names reading their numbers", () => {
    expect(hiveSummaryText(["reviewed", "alert", "unreviewed", "unreviewed"])).toBe(
      "1 alerta · 2 sin revisar · 1 revisada",
    );
    expect(hiveSummaryText(["alert", "alert", "pending", "pending", "stale"])).toBe(
      "2 alertas · 2 pendientes · 1 sin sincronizar",
    );
    expect(hiveSummaryText([])).toBe("");
    expect(["Uno", "10", "2", "1", "Colmena 12", "Colmena 3"].sort(compareCodes)).toEqual([
      "1", "2", "10", "Colmena 3", "Colmena 12", "Uno",
    ]);
  });
});
