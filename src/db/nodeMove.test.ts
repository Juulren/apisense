import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Repository } from "./Repository";
import type { EntityMap, SqlValue } from "./types";
import { addHive } from "../services/Hives";

function setup() {
  const db = new DatabaseSync(":memory:");
  return new Repository(
    {
      exec: async (sql) => {
        db.exec(sql);
      },
      run: async (sql, params = []) => ({
        changes: Number(db.prepare(sql).run(...params).changes),
      }),
      all: async <T>(sql: string, params: SqlValue[] = []) =>
        db.prepare(sql).all(...params) as T[],
      close: async () => {
        db.close();
      },
    },
    randomUUID,
  );
}
const EUI = "70b3d57ed00000a1";

async function twoHives() {
  const repo = setup();
  await repo.initialize();
  const apiary = await repo.save("apiaries", {
    user_id: "o",
    name: "A",
    latitude: null,
    longitude: null,
    check_interval_minutes: 15,
  });
  const one = await addHive(repo, apiary.id, "Uno");
  const two = await addHive(repo, apiary.id, "Dos");
  const mic = await repo.save("iot_microphones", {
    hive_id: one.id,
    mac_address: "LORA-0000A1",
    firmware_version: "lorawan",
    battery_level: 0,
    sampling_rate_hz: 16000,
    is_online: 0,
    last_seen_at: null,
    calibration_db: 0,
    dev_eui: EUI,
  });
  return { repo, one, two, mic };
}
const later = new Date(Date.now() + 60_000).toISOString();
/** What the server sends for the microphone that now has the node. */
const moved = (hiveId: string): EntityMap["iot_microphones"] => ({
  id: randomUUID(),
  hive_id: hiveId,
  mac_address: "LORA-0000A1",
  firmware_version: "lorawan",
  battery_level: 0,
  sampling_rate_hz: 16000,
  is_online: 0,
  last_seen_at: null,
  calibration_db: 0,
  dev_eui: EUI,
  updated_at: later,
  deleted_at: null,
  synced_at: later,
  local_revision: 0,
});
const euis = async (repo: Repository) =>
  Object.fromEntries(
    (await repo.list("iot_microphones", true)).map((m) => [m.hive_id, m.dev_eui]),
  );

describe("a node moved by an administrator reaches the phone", () => {
  // The phone allows each DevEUI once: without help this download would fail
  // for ever, and with it every download after it.
  it("downloads even if the new microphone arrives before the old one is cleared", async () => {
    const { repo, one, two } = await twoHives();
    await repo.applyRemote("iot_microphones", [moved(two.id)]);
    expect(await euis(repo)).toEqual({ [one.id]: null, [two.id]: EUI });
  });
  it("downloads even while the phone has a change of its own waiting on the old one", async () => {
    const { repo, one, two, mic } = await twoHives();
    await repo.save("iot_microphones", { ...mic, calibration_db: 3 });
    await repo.applyRemote("iot_microphones", [moved(two.id)]);
    expect(await euis(repo)).toEqual({ [one.id]: null, [two.id]: EUI });
  });
  it("leaves other nodes alone", async () => {
    const { repo, one, two } = await twoHives();
    await repo.applyRemote("iot_microphones", [{ ...moved(two.id), dev_eui: "70b3d57ed00000b2" }]);
    expect(await euis(repo)).toEqual({ [one.id]: EUI, [two.id]: "70b3d57ed00000b2" });
  });
});

describe("a node the server did not accept", () => {
  it("is corrected even when the phone's clock runs ahead of the server's", async () => {
    const { repo, two } = await twoHives();
    const ahead = new Date(Date.now() + 3_600_000).toISOString();
    // As the phone is left after an upload went through: nothing waiting.
    const sent = { ...moved(two.id), dev_eui: "70b3d57ed00000b2", updated_at: ahead, synced_at: ahead };
    await repo.applyRemote("iot_microphones", [sent]);
    await repo.applyRemote("iot_microphones", [{ ...sent, dev_eui: null, updated_at: later }]);
    expect((await euis(repo))[two.id]).toBeNull();
  });
});
