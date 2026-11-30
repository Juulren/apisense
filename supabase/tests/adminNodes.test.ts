import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "./scaffold";

const BOSS = "00000000-0000-4000-8000-0000000000a1";
const HELPER = "00000000-0000-4000-8000-0000000000a2";
const ANA = "00000000-0000-4000-8000-0000000000a3";
const BETO = "00000000-0000-4000-8000-0000000000a4";
const APIARY_A = "00000000-0000-4000-8000-0000000000b1";
const APIARY_B = "00000000-0000-4000-8000-0000000000b2";
const ONE = "00000000-0000-4000-8000-0000000000c1";
const TWO = "00000000-0000-4000-8000-0000000000c2";
const THEIRS = "00000000-0000-4000-8000-0000000000c3";
const EUI = "70b3d57ed00000a1";
const NEW_EUI = "70b3d57ed00000b2";

let db: PGlite;
async function asUser(id: string) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec("set role authenticated");
}
async function asOwner() {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
}
async function refused(sql: string, params: unknown[] = []) {
  await db.exec("savepoint attempt");
  try {
    await db.query(sql, params);
  } catch (error) {
    await db.exec("rollback to savepoint attempt");
    return error as { code: string; message: string };
  }
  await db.exec("release savepoint attempt");
  throw new Error(`Debió rechazarse: ${sql}`);
}
/** What the server holds, whoever is asking. */
async function mics(hive: string) {
  await db.exec("reset role");
  const rows = await db.query<{ id: string; dev_eui: string | null }>(
    "select id, dev_eui from public.iot_microphones where hive_id=$1 order by updated_at, id",
    [hive],
  );
  return rows.rows;
}
const nodeOwner = async (eui: string) => {
  await db.exec("reset role");
  return (await db.query<{ owner: string | null }>("select owner from public.lora_nodes where dev_eui=$1", [eui])).rows[0]?.owner;
};
const link = (hive: string, eui: string, replace = false) =>
  db.query<{ id: string }>("select public.admin_link_node($1,$2,$3) id", [hive, eui, replace]);
/** The phone's upload: the whole row, by id. */
const upload = (id: string, hive: string, eui: string | null, deleted = false) =>
  db.query(
    `insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui,deleted_at)
       values ($1,$2,'LORA-0000A1','lorawan',0,16000,0,$3,$4)
     on conflict (id) do update set hive_id=excluded.hive_id, mac_address=excluded.mac_address, dev_eui=excluded.dev_eui, deleted_at=excluded.deleted_at`,
    [id, hive, eui, deleted ? new Date().toISOString() : null],
  );

beforeAll(async () => {
  db = await createDatabase();
  for (const [id, email] of [[BOSS, "jefa"], [HELPER, "ayuda"], [ANA, "ana"], [BETO, "beto"]])
    await db.query("insert into auth.users(id,email) values ($1,$2)", [id, `${email}@ejemplo.test`]);
  await db.query("update public.app_roles set role='superadmin' where user_id=$1", [BOSS]);
  await db.query("insert into public.apiaries(id,user_id,name) values ($1,$2,'De Ana'),($3,$4,'De Beto')", [APIARY_A, ANA, APIARY_B, BETO]);
  await db.query(
    "insert into public.hives(id,apiary_id,code) values ($1,$2,'Uno'),($3,$2,'Dos'),($4,$5,'Ajena')",
    [ONE, APIARY_A, TWO, THEIRS, APIARY_B],
  );
}, 60000);
beforeEach(async () => {
  await db.exec("begin");
});
afterEach(async () => {
  await db.exec("rollback");
  await asOwner();
});
afterAll(async () => {
  await db.close();
});

describe("linking a node from administration", () => {
  it("registers a new node for the hive's owner, who can then receive from it", async () => {
    await asUser(BOSS);
    const done = await link(ONE, "70:B3:D5:7E D0-00-00-A1");
    expect(await mics(ONE)).toEqual([{ id: done.rows[0]!.id, dev_eui: EUI }]);
    expect(await nodeOwner(EUI)).toBe(ANA);
    // Nobody can claim it from the app: its code is random and told to nobody.
    await asUser(BETO);
    const claim = await db.query("select public.claim_lora_node($1,'cualquier-codigo') ok", [EUI]);
    expect(claim.rows).toEqual([{ ok: false }]);
  });
  it("keeps the hive's microphone when the same node is linked again", async () => {
    await asUser(BOSS);
    const first = (await link(ONE, EUI)).rows[0]!.id;
    await asUser(BOSS);
    expect((await link(ONE, EUI)).rows[0]!.id).toBe(first);
    expect(await mics(ONE)).toHaveLength(1);
  });
  it("asks before taking a node from another hive, then moves it, clearing first", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    await asUser(BOSS);
    expect((await refused("select public.admin_link_node($1,$2)", [TWO, EUI])).code).toBe("AP001");
    await link(TWO, EUI, true);
    const one = await mics(ONE);
    const two = await mics(TWO);
    expect(one.map((m) => m.dev_eui)).toEqual([null]);
    expect(two.map((m) => m.dev_eui)).toEqual([EUI]);
    // The phone applies changes by updated_at: the old one is cleared before.
    const order = await db.query<{ hive_id: string }>("select hive_id from public.iot_microphones order by updated_at, id");
    expect(order.rows.map((r) => r.hive_id)).toEqual([ONE, TWO]);
  });
  it("moves a node between accounts only when told to", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    await asUser(BOSS);
    expect((await refused("select public.admin_link_node($1,$2)", [THEIRS, EUI])).code).toBe("AP001");
    await link(THEIRS, EUI, true);
    expect(await nodeOwner(EUI)).toBe(BETO);
    expect((await mics(ONE)).map((m) => m.dev_eui)).toEqual([null]);
  });
  it("leaves one node per hive, freeing the one replaced", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    await asUser(BOSS);
    expect((await refused("select public.admin_link_node($1,$2)", [ONE, NEW_EUI])).code).toBe("AP002");
    await link(ONE, NEW_EUI, true);
    expect((await mics(ONE)).map((m) => m.dev_eui)).toEqual([NEW_EUI]);
    expect(await nodeOwner(EUI)).toBeNull();
    expect(await nodeOwner(NEW_EUI)).toBe(ANA);
  });
  it("frees a DevEUI held by a removed microphone", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    await db.exec("reset role");
    await db.query("update public.iot_microphones set deleted_at=now() where hive_id=$1", [ONE]);
    await asUser(BOSS);
    await link(ONE, EUI);
    await db.exec("reset role");
    const rows = await db.query("select dev_eui, deleted_at is null live from public.iot_microphones where dev_eui is not null");
    expect(rows.rows).toEqual([{ dev_eui: EUI, live: true }]);
  });
  it("unlinks, and the node stops belonging to anyone", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    await asUser(BOSS);
    await db.query("select public.admin_unlink_node($1)", [ONE]);
    expect((await mics(ONE)).map((m) => m.dev_eui)).toEqual([null]);
    expect(await nodeOwner(EUI)).toBeNull();
    const log = await db.query<{ action: string }>("select action from public.admin_actions order by id");
    expect(log.rows.map((r) => r.action)).toEqual(["link_node", "unlink_node"]);
  });
  it("refuses a badly written DevEUI and a removed hive", async () => {
    await asUser(BOSS);
    expect((await refused("select public.admin_link_node($1,'xyz')", [ONE])).code).toBe("22023");
    await db.exec("reset role");
    await db.query("update public.hives set deleted_at=now() where id=$1", [ONE]);
    await asUser(BOSS);
    expect((await refused("select public.admin_link_node($1,$2)", [ONE, EUI])).code).toBe("P0002");
  });
});

describe("who may configure", () => {
  const calls = () => [
    `select public.admin_link_node('${ONE}','${EUI}',true)`,
    `select public.admin_unlink_node('${ONE}')`,
    `select public.admin_rename_hive('${ONE}','Otra')`,
    `select public.admin_hive_owner('${ONE}')`,
  ];
  it("is nobody without the permission, the hive's owner included", async () => {
    for (const user of [ANA, BETO]) {
      await asUser(user);
      for (const sql of calls()) expect((await refused(sql)).code).toBe("42501");
    }
    await asOwner();
    await db.exec("set role anon");
    for (const sql of calls()) expect((await refused(sql)).code).toBe("42501");
  });
  it("gives an administrator only what was switched on", async () => {
    await asUser(BOSS);
    await db.query("select public.admin_set_access($1,'admin',true,false,true)", [HELPER]);
    await asUser(HELPER);
    await link(ONE, EUI);
    await asUser(HELPER);
    expect((await refused("select public.admin_rename_hive($1,'Otra')", [ONE])).code).toBe("42501");
    await asUser(BOSS);
    await db.query("select public.admin_set_access($1,'admin',true,true,false)", [HELPER]);
    await asUser(HELPER);
    expect((await refused("select public.admin_unlink_node($1)", [ONE])).code).toBe("42501");
    await db.query("select public.admin_rename_hive($1,' Reina ')", [ONE]);
    await db.exec("reset role");
    expect((await db.query("select code from public.hives where id=$1", [ONE])).rows).toEqual([{ code: "Reina" }]);
  });
  it("refuses a name already used in the apiary", async () => {
    await asUser(BOSS);
    expect((await refused("select public.admin_rename_hive($1,'dos')", [ONE])).code).toBe("AP003");
    expect((await refused("select public.admin_rename_hive($1,'   ')", [ONE])).code).toBe("22023");
  });
  it("does not let a setting a client could send open the guard", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    await db.exec("reset role");
    await db.query("update public.iot_microphones set dev_eui=null where hive_id=$1", [ONE]);
    // Beto, on a hive of his own, tries to take Ana's free node.
    await asUser(BETO);
    for (const flag of ["apisense.admin_node", "request.jwt.claim.role"])
      await db.query("select set_config($1,'on',true)", [flag]);
    const mine = await db.query(
      "insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui) values (gen_random_uuid(),$1,'X','v',0,16000,0,$2) returning dev_eui",
      [THEIRS, EUI],
    );
    expect(mine.rows).toEqual([{ dev_eui: null }]);
  });
  it("tells a user nothing about other people's nodes", async () => {
    await asUser(BOSS);
    await link(ONE, EUI);
    for (const [user, hive, answer] of [[ANA, ONE, true], [BETO, ONE, false], [BETO, THEIRS, false]] as const) {
      await asUser(user);
      const result = await db.query("select public.node_is_mine($1,$2) ok", [EUI, hive]);
      expect(result.rows).toEqual([{ ok: answer }]);
    }
  });
  it("does not free without asking what only a removed microphone still held", async () => {
    await asUser(BOSS);
    await link(ONE, NEW_EUI);
    await db.exec("reset role");
    await db.query("update public.iot_microphones set deleted_at=now() where hive_id=$1", [ONE]);
    await asUser(BOSS);
    await link(ONE, EUI);
    expect(await nodeOwner(NEW_EUI)).toBe(ANA);
  });
});

describe("a phone uploading what it had before", () => {
  const linked = async () => {
    await asUser(BOSS);
    return (await link(ONE, EUI)).rows[0]!.id;
  };
  it("cannot bring a node back after it was unlinked, and its upload still succeeds", async () => {
    const mic = await linked();
    await asUser(BOSS);
    await db.query("select public.admin_unlink_node($1)", [ONE]);
    await asUser(ANA);
    await upload(mic, ONE, EUI);
    expect(await mics(ONE)).toEqual([{ id: mic, dev_eui: null }]);
  });
  it("cannot take back a node that moved to another of its hives", async () => {
    const mic = await linked();
    await asUser(BOSS);
    await link(TWO, EUI, true);
    await asUser(ANA);
    // Still Ana's node, so it is not thrown away: the unique index refuses it
    // while the other microphone holds it. (The phone then downloads the move,
    // which clears its old row, and sends that.)
    expect((await refused(
      "insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui) values ($1,$2,'X','v',0,16000,0,$3) on conflict (id) do update set dev_eui=excluded.dev_eui",
      [mic, ONE, EUI],
    )).code).toBe("23505");
    expect((await mics(TWO)).map((m) => m.dev_eui)).toEqual([EUI]);
    await asUser(ANA);
    await upload(mic, ONE, null);
    expect(await mics(ONE)).toEqual([{ id: mic, dev_eui: null }]);
  });
  it("does not lose a new pairing that arrives before the old hive's removal", async () => {
    const old = await linked();
    const fresh = "00000000-0000-4000-8000-0000000000d9";
    await asUser(ANA);
    expect((await refused(
      "insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui) values ($1,$2,'X','v',0,16000,0,$3)",
      [fresh, TWO, EUI],
    )).code).toBe("23505");
    await asUser(ANA);
    await upload(old, ONE, null, true);
    await asUser(ANA);
    await upload(fresh, TWO, EUI);
    expect(await mics(TWO)).toEqual([{ id: fresh, dev_eui: EUI }]);
  });
  it("cannot wipe or overwrite the node an administrator put on its microphone", async () => {
    const mic = await linked();
    await asUser(BOSS);
    await link(ONE, NEW_EUI, true);
    for (const stale of [null, EUI]) {
      await asUser(ANA);
      await upload(mic, ONE, stale);
      expect(await mics(ONE)).toEqual([{ id: mic, dev_eui: NEW_EUI }]);
    }
  });
  it("still frees the node when the owner removes the hive", async () => {
    const mic = await linked();
    await asUser(ANA);
    await upload(mic, ONE, null, true);
    expect(await mics(ONE)).toEqual([{ id: mic, dev_eui: null }]);
  });
  it("cannot carry a linked microphone to a hive of its own to receive another's node", async () => {
    await asUser(BOSS);
    const mic = (await link(THEIRS, EUI)).rows[0]!.id;
    // Ana does not own it: the row policies hide it, and an insert by that id is refused.
    await asUser(ANA);
    expect((await refused(
      "insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui) values ($1,$2,'X','v',0,16000,0,$3) on conflict (id) do update set hive_id=excluded.hive_id, dev_eui=excluded.dev_eui",
      [mic, ONE, EUI],
    )).code).toMatch(/^(42501|23505)$/);
    expect((await mics(THEIRS)).map((m) => m.dev_eui)).toEqual([EUI]);
  });
});
