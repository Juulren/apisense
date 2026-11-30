import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { Repository } from "../db/Repository";
import type { EdgeVerdict, SqlPort } from "../db/types";
import {
  hiveStatusSettings,
  parseMarks,
  setHiveMark,
  withMarkedAlerts,
  STATUS_KEYS,
} from "./HiveMarks";
import { hiveReview } from "./HiveStatus";
import type { NodeState } from "./NodeStatus";

const NOW = new Date("2026-11-20T12:00:00.000Z");
const repositories: Repository[] = [];
afterEach(async () => {
  for (const repository of repositories.splice(0)) await repository.close();
});

async function setup() {
  const db = new DatabaseSync(":memory:");
  const port: SqlPort = {
    exec: async (sql) => {
      db.exec(sql);
    },
    run: async (sql, params = []) => ({
      changes: Number(db.prepare(sql).run(...params).changes),
    }),
    all: async <T>(sql: string, params: (string | number | null)[] = []) =>
      db.prepare(sql).all(...params) as T[],
    close: async () => db.close(),
  };
  const repo = new Repository(port, randomUUID, () => NOW);
  await repo.initialize();
  repositories.push(repo);
  const apiary = await repo.save("apiaries", {
    user_id: "owner",
    name: "Maní",
    latitude: null,
    longitude: null,
    check_interval_minutes: 15,
  });
  const hive = await repo.save("hives", {
    apiary_id: apiary.id,
    code: "Uno",
    queen_status: "unknown",
    health_score: null,
    last_audio_check_at: null,
  });
  const alert = (recorded_at = NOW.toISOString()) =>
    repo.save("edge_verdicts", {
      hive_id: hive.id,
      device_id: null,
      recorded_at,
      source: "lora",
      format_version: 1,
      class_map_version: 1,
      class_code: 1,
      confidence: 0.8,
      temperature_c: null,
      battery_v: null,
      flags: 0,
      uplink_counter: null,
      dedupe_key: null,
      raw_payload: null,
      review: null,
      reviewed_at: null,
      review_note: null,
    });
  const verdicts = () => repo.list("edge_verdicts");
  const marks = async () => parseMarks(await repo.setting("hive_marks"));
  return { repo, hive, alert, verdicts, marks };
}

const tile = (
  verdicts: EdgeVerdict[],
  extra: Partial<Parameters<typeof hiveReview>[0]> = {},
) =>
  hiveReview({
    hiveId: verdicts[0]?.hive_id ?? "h1",
    verdicts,
    inspections: [],
    frequency: "weekly",
    node: { kind: "none" },
    now: NOW,
    auto: false,
    ...extra,
  });

describe("the hive state chosen by hand", () => {
  it("is automatic unless turned off, and reads only keys the app loads", () => {
    expect(hiveStatusSettings({})).toEqual({ auto: true, marks: {} });
    expect(hiveStatusSettings({ auto_status: "0", hive_marks: '{"a":"pending"}' })).toEqual({
      auto: false,
      marks: { a: "pending" },
    });
    const asked = new Set<string>();
    hiveStatusSettings(new Proxy({}, { get: (_t, key) => (asked.add(String(key)), undefined) }));
    expect([...asked].sort()).toEqual([...STATUS_KEYS].sort());
  });
  it("ignores a broken or unknown saved value", () => {
    for (const raw of ["nada", "[1]", "null", "7"]) expect(parseMarks(raw)).toEqual({});
    expect(parseMarks('{"a":"reviewed","b":"stale","c":3}')).toEqual({ a: "reviewed" });
  });
  it("shows what was chosen, whatever the automatic rules would say", () => {
    const silent: NodeState = { kind: "silent", lastAt: null, hours: null };
    expect(tile([], { mark: "reviewed", node: silent })).toMatchObject({
      state: "reviewed",
      line: "Sin reportar",
    });
    expect(tile([], { mark: "pending", node: { kind: "stale" } })).toMatchObject({
      state: "pending",
      line: "Sin sincronizar",
    });
    expect(tile([], { mark: "alert" }).state).toBe("alert");
    // Nothing chosen yet.
    expect(tile([]).state).toBe("unreviewed");
    // With the automatic state on the choice is not looked at.
    expect(tile([], { mark: "reviewed", auto: true }).state).toBe("unreviewed");
  });
  it("one touch attends the pending alerts and keeps the choice", async () => {
    const f = await setup();
    await f.alert();
    await f.alert("2026-11-20T11:00:00.000Z");
    expect(tile(await f.verdicts(), { mark: "reviewed" }).state).toBe("alert");
    await setHiveMark(f.repo, await f.verdicts(), f.hive.id, "reviewed", NOW);
    expect((await f.verdicts()).map((v) => v.review)).toEqual(["seen", "seen"]);
    expect(await f.marks()).toEqual({ [f.hive.id]: "reviewed" });
    expect(tile(await f.verdicts(), { mark: "reviewed" }).state).toBe("reviewed");
  });
  it("never hides an alert that arrives afterwards, even with an older time", async () => {
    const f = await setup();
    await setHiveMark(f.repo, await f.verdicts(), f.hive.id, "reviewed", NOW);
    // The node keeps messages while it has no signal and sends them late.
    await f.alert("2026-11-01T00:00:00.000Z");
    expect(tile(await f.verdicts(), { mark: "reviewed" }).state).toBe("alert");
  });
  it("choosing Alerta leaves the node's alerts waiting", async () => {
    const f = await setup();
    await f.alert();
    await setHiveMark(f.repo, await f.verdicts(), f.hive.id, "alert", NOW);
    expect((await f.verdicts()).map((v) => v.review)).toEqual([null]);
  });
  it("keeps each hive's choice apart", async () => {
    const f = await setup();
    await setHiveMark(f.repo, [], "a", "pending");
    await setHiveMark(f.repo, [], "b", "alert");
    await setHiveMark(f.repo, [], "a", "unreviewed");
    expect(await f.marks()).toEqual({ a: "unreviewed", b: "alert" });
  });
  it("lists a hive marked Alerta on the home screen, once and only by hand", () => {
    const hives = [{ id: "a" }, { id: "b" }] as never[];
    const silent = {
      hive: { id: "a" },
      status: { label: "Sin reportar", tone: "amber", detail: "", stable: false },
    } as never;
    const marks = { a: "alert" as const };
    const rows = withMarkedAlerts([silent], hives, { auto: false, marks });
    expect(rows.map((r) => [r.hive.id, r.status.label, r.marked])).toEqual([["a", "Alerta", true]]);
    expect(withMarkedAlerts([silent], hives, { auto: true, marks })).toEqual([silent]);
  });
});
