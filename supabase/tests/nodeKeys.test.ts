import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeSql,
  CONFIRM,
  createSql,
  keyHash,
  MARK,
  missingSql,
  newKey,
  nodeId,
  nodeIdFromMac,
  revokeSql,
  run,
  saveSql,
} from "../../scripts/node-keys.mjs";
import { sha256Hex } from "../functions/_shared/nodeUplinkHandler";
import { createDatabase } from "./scaffold";

const ID = "246f28fffeaabbcc";
const HIVE = "00000000-0000-4000-8000-0000000000c1";
let db: PGlite;

beforeAll(async () => {
  db = await createDatabase();
  const owner = "00000000-0000-4000-8000-0000000000a3";
  const apiary = "00000000-0000-4000-8000-0000000000b1";
  await db.query("insert into auth.users(id) values ($1)", [owner]);
  await db.query("insert into public.apiaries(id,user_id,name) values ($1,$2,'A')", [apiary, owner]);
  await db.query("insert into public.hives(id,apiary_id,code) values ($1,$2,'Uno')", [HIVE, apiary]);
}, 60000);
beforeEach(async () => {
  await db.exec("begin");
});
afterEach(async () => {
  await db.exec("rollback");
});
afterAll(async () => {
  await db.close();
});

const rows = async (sql: string) => (await db.query<any>(sql)).rows;

describe("node ids and keys", () => {
  it("derives the 16-digit id from the board's MAC", () => {
    expect(nodeIdFromMac("24:6F:28:AA:BB:CC")).toBe(ID);
    expect(nodeIdFromMac("24-6f-28-aa-bb-cc")).toBe(ID);
    expect(() => nodeIdFromMac("24:6F:28")).toThrow("MAC");
  });
  it.each(["", "246f28", `${ID}'; delete from public.node_keys; --`, "zz6f28fffeaabbcc"])(
    "refuses to build SQL for the id %j",
    (bad) => {
      expect(() => nodeId(bad)).toThrow();
      expect(() => revokeSql(bad)).toThrow();
      expect(() => missingSql(bad)).toThrow();
    },
  );
  it("makes long random keys and the same fingerprint the server computes", async () => {
    const key = newKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(newKey()).not.toBe(key);
    expect(keyHash(key)).toBe(await sha256Hex(key));
  });
});

describe("the statements on the real tables", () => {
  const first = "1".repeat(64);
  const second = "2".repeat(64);
  const stored = () => rows("select key_hash, revoked_at is null as vigente from public.node_keys");

  it("creates once, replaces only on request, revokes and revives", async () => {
    expect(await rows(changeSql(ID, first))).toEqual([]);
    expect(await rows(createSql(ID, first))).toEqual([{ marca: MARK }]);
    expect(await rows(createSql(ID, second))).toEqual([]);
    expect(await stored()).toEqual([{ key_hash: first, vigente: true }]);
    expect(await rows(revokeSql(ID))).toEqual([{ marca: MARK }]);
    expect(await stored()).toEqual([{ key_hash: first, vigente: false }]);
    expect(await rows(changeSql(ID, second))).toEqual([{ marca: MARK }]);
    expect(await stored()).toEqual([{ key_hash: second, vigente: true }]);
    expect(await rows("select 1 from public.lora_nodes")).toEqual([]);
  });
  it("saves a fingerprint whether or not the node had a key, reviving a revoked one", async () => {
    expect(await rows(saveSql(ID, first))).toEqual([{ marca: MARK }]);
    await rows(revokeSql(ID));
    expect(await rows(saveSql(ID, second))).toEqual([{ marca: MARK }]);
    expect(await stored()).toEqual([{ key_hash: second, vigente: true }]);
    expect(await rows("select 1 from public.lora_nodes")).toEqual([]);
    expect(saveSql(ID, first)).not.toContain(MARK);
    expect(() => saveSql(ID, "corta")).toThrow("Huella");
  });
  it("lists the message numbers that did not arrive, start by start", async () => {
    const add = (boot: number, seq: number, ago: string, id = ID) =>
      db.query(
        `insert into public.edge_verdicts(id,hive_id,recorded_at,source,format_version,class_map_version,class_code,confidence,uplink_counter,dedupe_key)
           values (gen_random_uuid(),$1,now() - $2::interval,'lora',1,1,0,0.8,$3,$4)`,
        [HIVE, ago, seq, `node:${id}:${boot}:${seq}:${boot * 1000 + seq}`],
      );
    for (const seq of [0, 1, 4, 5]) await add(1, seq, `${100 - seq} minutes`);
    for (const seq of [0, 1]) await add(2, seq, `${50 - seq} minutes`);
    await add(3, 7, "40 days");
    await add(1, 2, "10 minutes", "246f28fffe000000");
    expect(await rows(missingSql(ID))).toMatchObject([
      { arranque: 1, primero: 0, ultimo: 5, recibidos: 4, faltan: 2, huecos: "2,3" },
      { arranque: 2, primero: 0, ultimo: 1, recibidos: 2, faltan: 0, huecos: null },
    ]);
  });
});

describe("a node's key and its owner", () => {
  const A = "00000000-0000-4000-8000-0000000000a3";
  const B = "00000000-0000-4000-8000-0000000000a4";
  const alive = async () => (await rows("select revoked_at is null as vigente from public.node_keys"))[0]?.vigente;
  const owner = (id: string | null) =>
    db.query("update public.lora_nodes set owner = $1 where dev_eui = $2", [id, ID]);
  const prepare = async () => {
    await db.query("insert into auth.users(id) values ($1)", [B]);
    await db.query("insert into public.lora_nodes(dev_eui, claim_hash) values ($1, $2)", [ID, "c".repeat(64)]);
    await rows(saveSql(ID, "1".repeat(64)));
  };
  it("keeps the key made before the node is first linked, and while the owner stays", async () => {
    await prepare();
    await owner(A);
    expect(await alive()).toBe(true);
    await owner(A);
    await db.query("update public.lora_nodes set failed_attempts = 1 where dev_eui = $1", [ID]);
    expect(await alive()).toBe(true);
  });
  it.each([
    ["the node is unlinked", () => owner(null)],
    ["it passes to another account", () => owner(B)],
    ["its record is removed", () => db.query("delete from public.lora_nodes where dev_eui = $1", [ID])],
  ])("revokes it when %s", async (_why, change) => {
    await prepare();
    await owner(A);
    await change();
    expect(await alive()).toBe(false);
  });
});

describe("the command", () => {
  const call = (argv: string[], answer = { ok: true, output: MARK, error: "" }, isTerminal = true) => {
    const query = vi.fn((_sql: string) => answer);
    const printed: string[] = [];
    const code = run(argv, { query, isTerminal, print: (t: string) => printed.push(t), makeKey: () => "ab".repeat(32) });
    return { code, query, text: printed.join("\n") };
  };
  const KEY = "ab".repeat(32);

  it.each(["crear", "cambiar", "anular"])("%s sends nothing without the confirmation", (command) => {
    const r = call([command, ID]);
    expect(r.code).toBe(2);
    expect(r.query).not.toHaveBeenCalled();
    expect(r.text).not.toContain(KEY);
  });
  it.each(["crear", "cambiar"])("%s refuses to print a key outside a terminal and sends nothing", (command) => {
    const r = call([command, ID, CONFIRM], undefined, false);
    expect(r.code).toBe(2);
    expect(r.query).not.toHaveBeenCalled();
    expect(r.text).not.toContain(KEY);
  });
  it("sends only the fingerprint and then shows the key", () => {
    const r = call(["crear", ID, CONFIRM]);
    expect(r.code).toBe(0);
    const sql = r.query.mock.calls[0]![0];
    expect(sql).toContain(keyHash(KEY));
    expect(sql).not.toContain(KEY);
    // Success is read from the answer: the statement alone must not look like one.
    for (const statement of [sql, revokeSql(ID), changeSql(ID, keyHash(KEY))])
      expect(statement).not.toContain(MARK);
    expect(r.text).toContain(KEY);
  });
  it.each([
    [{ ok: false, output: "", error: "sin conexión" }],
    [{ ok: true, output: "[]", error: "" }],
  ])("shows no key when nothing was saved", (answer) => {
    const r = call(["crear", ID, CONFIRM], answer);
    expect(r.code).toBe(1);
    expect(r.text).not.toContain(KEY);
  });
  it("saves a given fingerprint only with the confirmation, and never prints a key", () => {
    const hash = keyHash(KEY);
    expect(call(["guardar-huella", ID, hash]).query).not.toHaveBeenCalled();
    const done = call(["guardar-huella", ID, hash, CONFIRM], undefined, false);
    expect(done.code).toBe(0);
    expect(done.query.mock.calls[0]![0]).toContain(hash);
    expect(done.text).not.toContain(KEY);
    expect(call(["guardar-huella", ID, hash, CONFIRM], { ok: true, output: "[]", error: "" }).code).toBe(1);
    expect(() => call(["guardar-huella", ID, "x'); drop table public.node_keys; --", CONFIRM])).toThrow("Huella");
  });
  it("reads the gaps without asking for confirmation", () => {
    const r = call(["faltantes", ID], { ok: true, output: "[]", error: "" }, false);
    expect(r.code).toBe(0);
    expect(r.query.mock.calls[0]![0]).not.toMatch(/insert|update|delete/i);
  });
});
