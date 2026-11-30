import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { base64FromBytes, encodeEdgePayload } from "../functions/_shared/edgePayload";
import type { VerdictInsert } from "../functions/_shared/loraUplinkHandler";
import {
  createNodeUplinkHandler,
  MAX_AGE_MS,
  sha256Hex,
  type NodeUplinkDependencies,
} from "../functions/_shared/nodeUplinkHandler";
import { createDatabase } from "./scaffold";

const KEEPER = "00000000-0000-4000-8000-0000000000a3";
const OTHER = "00000000-0000-4000-8000-0000000000a4";
const APIARY = "00000000-0000-4000-8000-0000000000b1";
const OTHER_APIARY = "00000000-0000-4000-8000-0000000000b2";
const HIVE = "00000000-0000-4000-8000-0000000000c1";
const OTHER_HIVE = "00000000-0000-4000-8000-0000000000c2";
const MIC = "00000000-0000-4000-8000-0000000000d1";
const OTHER_MIC = "00000000-0000-4000-8000-0000000000d2";
const EUI = "70b3d57ed00000a1";
const OTHER_EUI = "70b3d57ed00000a2";
const UNLINKED_EUI = "70b3d57ed00000a3";
const KEY = "a1".repeat(32);
const OTHER_KEY = "b2".repeat(32);

let db: PGlite;

/** The same reads and writes as functions/node-uplink/index.ts, on the real tables. */
const deps: NodeUplinkDependencies = {
  async findKeyHash(devEui) {
    const r = await db.query<{ key_hash: string }>(
      "select key_hash from public.node_keys where dev_eui=$1 and revoked_at is null",
      [devEui],
    );
    return r.rows[0]?.key_hash ?? null;
  },
  async takeBudget(devEui, messages) {
    const r = await db.query<{ ok: boolean }>("select public.node_take_budget($1,$2) as ok", [devEui, messages]);
    return r.rows[0]!.ok;
  },
  async findNode(devEui) {
    const r = await db.query<{ id: string; hive_id: string }>(
      "select id,hive_id from public.iot_microphones where dev_eui=$1 and deleted_at is null",
      [devEui],
    );
    return r.rows[0] ?? null;
  },
  async hiveIsLive(hiveId) {
    const r = await db.query("select 1 from public.hives where id=$1 and deleted_at is null", [hiveId]);
    return r.rows.length > 0;
  },
  async insertVerdicts(rows: VerdictInsert[]) {
    const columns = Object.keys(rows[0]!) as (keyof VerdictInsert)[];
    const values = rows.flatMap((row) => columns.map((c) => row[c]));
    const places = rows
      .map((_, i) => `(${columns.map((__, j) => `$${i * columns.length + j + 1}`).join(",")})`)
      .join(",");
    const r = await db.query<{ dedupe_key: string }>(
      `insert into public.edge_verdicts(${columns.join(",")}) values ${places}
         on conflict (dedupe_key) do nothing returning dedupe_key`,
      values,
    );
    return r.rows.map((row) => row.dedupe_key);
  },
};

const payload = (classCode: number, flags = 0) =>
  base64FromBytes(
    encodeEdgePayload({ classCode, confidence: 0.8, temperatureC: null, batteryV: 3.3, flags }),
  );
const secondsAgo = (ms: number) => Math.floor((Date.now() - ms) / 1000);
const message = (seq: number, agoMs = 60_000, classCode = 0, boot = 1) => ({
  boot,
  seq,
  at: secondsAgo(agoMs),
  data: payload(classCode),
});

async function send(
  messages: unknown,
  { eui = EUI, key = KEY, handler = createNodeUplinkHandler(deps) } = {},
) {
  const response = await handler(
    new Request("https://test/node-uplink", {
      method: "POST",
      headers: { "x-node-id": eui, "x-node-key": key },
      body: JSON.stringify({ messages }),
    }),
  );
  return { code: response.status, body: (await response.json()) as any };
}
const stored = async () =>
  (await db.query<any>("select * from public.edge_verdicts order by uplink_counter")).rows;
const events = async () => (await db.query("select kind from public.alert_events")).rows;

beforeAll(async () => {
  db = await createDatabase();
  await db.query("insert into auth.users(id) values ($1),($2)", [KEEPER, OTHER]);
  await db.query("insert into public.apiaries(id,user_id,name) values ($1,$2,'A'),($3,$4,'B')", [APIARY, KEEPER, OTHER_APIARY, OTHER]);
  await db.query("insert into public.hives(id,apiary_id,code) values ($1,$2,'Uno'),($3,$4,'Dos')", [HIVE, APIARY, OTHER_HIVE, OTHER_APIARY]);
  await db.query("insert into public.lora_nodes(dev_eui,claim_hash,owner) values ($1,$2,$3),($4,$2,$5)", [EUI, "c".repeat(64), KEEPER, OTHER_EUI, OTHER]);
  for (const [mic, hive, eui] of [[MIC, HIVE, EUI], [OTHER_MIC, OTHER_HIVE, OTHER_EUI]])
    await db.query(
      "insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui) values ($1,$2,'NODE','wifi',0,16000,0,$3)",
      [mic, hive, eui],
    );
  await db.query(
    "insert into public.node_keys(dev_eui,key_hash) values ($1,$2),($3,$4),($5,$2)",
    [EUI, await sha256Hex(KEY), OTHER_EUI, await sha256Hex(OTHER_KEY), UNLINKED_EUI],
  );
}, 60000);
beforeEach(async () => {
  await db.exec("begin");
});
afterEach(async () => {
  await db.exec("rollback");
  await db.exec("reset role");
});
afterAll(async () => {
  await db.close();
});

describe("node-uplink: each node's own key", () => {
  it("stores a message in the node's hive, as a node message", async () => {
    const answer = await send([message(0)]);
    expect(answer).toEqual({
      code: 200,
      body: { status: "ok", results: [{ boot: 1, seq: 0, status: "stored" }] },
    });
    expect(await stored()).toMatchObject([
      { hive_id: HIVE, device_id: MIC, source: "lora", uplink_counter: 0, battery_v: 3.3 },
    ]);
  });
  it.each([
    ["a wrong key", { key: "f".repeat(64) }],
    ["another node's key", { key: OTHER_KEY }],
    ["this key for another node", { eui: OTHER_EUI, key: KEY }],
    ["a node without a key", { eui: "70b3d57ed00000ff" }],
    ["a malformed key", { key: "short" }],
  ])("rejects %s and stores nothing", async (_name, who) => {
    expect(await send([message(0)], who)).toEqual({ code: 401, body: { error: "unauthorized" } });
    expect(await stored()).toEqual([]);
  });
  it("rejects a revoked key without touching the node's link or owner", async () => {
    await db.query("update public.node_keys set revoked_at=now() where dev_eui=$1", [EUI]);
    expect((await send([message(0)])).code).toBe(401);
    expect((await db.query("select hive_id from public.iot_microphones where dev_eui=$1", [EUI])).rows).toEqual([{ hive_id: HIVE }]);
    expect((await db.query("select owner from public.lora_nodes where dev_eui=$1", [EUI])).rows).toEqual([{ owner: KEEPER }]);
  });
  it("accepts the node id in capitals", async () => {
    expect((await send([message(0)], { eui: EUI.toUpperCase() })).code).toBe(200);
  });
  it("answers that it does not know a node that is not linked", async () => {
    expect(await send([message(0)], { eui: UNLINKED_EUI })).toEqual({ code: 200, body: { status: "unknown_device" } });
    expect(await stored()).toEqual([]);
  });
  it("ignores a node whose hive was removed", async () => {
    await db.query("update public.hives set deleted_at=now() where id=$1", [HIVE]);
    expect((await send([message(0)])).body).toEqual({ status: "ignored", reason: "hive_removed" });
    expect(await stored()).toEqual([]);
  });
});

describe("node-uplink: queues, retries and times", () => {
  it("does not store a retried batch twice", async () => {
    const batch = [message(0), message(1)];
    await send(batch);
    const again = await send(batch);
    expect(again.body.results.map((r: any) => r.status)).toEqual(["duplicate", "duplicate"]);
    expect(await stored()).toHaveLength(2);
  });
  it("stores once a message repeated inside one batch", async () => {
    const one = message(0);
    const answer = await send([one, one]);
    expect(answer.body.results.map((r: any) => r.status)).toEqual(["stored", "duplicate"]);
    expect(await stored()).toHaveLength(1);
  });
  it("keeps apart the same numbers from another start or after an erased flash", async () => {
    await send([message(0, 3_600_000, 0, 1)]);
    await send([message(0, 1_800_000, 0, 2)]);
    await send([message(0, 60_000, 0, 1)]);
    expect(await stored()).toHaveLength(3);
  });
  it("keeps the time of the measurement, not the time it arrived", async () => {
    const old = message(0, 3 * 86_400_000);
    await send([old]);
    expect(new Date((await stored())[0].recorded_at).getTime()).toBe(old.at * 1000);
  });
  it("answers each bad message on its own so the queue is not blocked", async () => {
    const good = message(5);
    const answer = await send([
      { ...message(0), at: secondsAgo(MAX_AGE_MS + 60_000) },
      { ...message(1), at: secondsAgo(-3_600_000) },
      { ...message(2), data: "AAAAAAAAAAA=" },
      { ...message(3), at: "ayer" },
      null,
      good,
    ]);
    expect(answer.code).toBe(200);
    expect(answer.body.results.map((r: any) => [r.status, r.reason])).toEqual([
      ["rejected", "too_old"],
      ["rejected", "future"],
      ["rejected", expect.any(String)],
      ["rejected", "shape"],
      ["rejected", "shape"],
      ["stored", undefined],
    ]);
    expect(await stored()).toMatchObject([{ uplink_counter: 5 }]);
  });
  it.each([[[]], [Array.from({ length: 51 }, (_, i) => message(i))], ["no"]])(
    "rejects a batch that is empty, too long or not a list",
    async (batch) => {
      expect((await send(batch)).code).toBe(400);
    },
  );
  it("takes a ten-day queue at once, then limits the node without losing its messages", async () => {
    const queue = Array.from({ length: 1440 }, (_, i) => message(i, (1440 - i) * 600_000));
    for (let i = 0; i < queue.length; i += 50) expect((await send(queue.slice(i, i + 50))).code).toBe(200);
    expect(await stored()).toHaveLength(1440);
    for (let i = 29; i < 60; i++) expect((await send([message(2000 + i)])).code).toBe(200);
    expect(await send([message(3000)])).toEqual({ code: 429, body: { error: "rate_limited" } });
    // The next window, the same message gets in.
    await db.query("update public.node_keys set window_start = now() - interval '11 minutes' where dev_eui=$1", [EUI]);
    expect((await send([message(3000)])).body.results[0].status).toBe("stored");
  }, 60000);
  it("caps what one key can send in a day, and one node does not spend another's", async () => {
    await db.query("update public.node_keys set day_messages = 4999 where dev_eui=$1", [EUI]);
    expect((await send([message(0), message(1)])).code).toBe(429);
    expect((await send([message(0)])).code).toBe(200);
    expect((await send([message(0)], { eui: OTHER_EUI, key: OTHER_KEY })).code).toBe(200);
    await db.query("update public.node_keys set day_start = now() - interval '25 hours' where dev_eui=$1", [EUI]);
    expect((await send([message(1)])).code).toBe(200);
  });
  it("does not spend the budget of a node on requests with a wrong key", async () => {
    await send([message(0)], { key: "f".repeat(64) });
    expect((await db.query("select window_requests, day_messages from public.node_keys where dev_eui=$1", [EUI])).rows).toEqual([
      { window_requests: 0, day_messages: 0 },
    ]);
  });
  it("asks the node to retry when storage fails", async () => {
    const handler = createNodeUplinkHandler({
      ...deps,
      insertVerdicts: async () => {
        throw new Error("down");
      },
    });
    expect(await send([message(0)], { handler })).toEqual({ code: 500, body: { error: "storage" } });
  });
});

describe("node-uplink: what the beekeeper sees", () => {
  it("notifies a different sound measured just now", async () => {
    await send([message(0, 60_000, 1)]);
    expect(await events()).toEqual([{ kind: "verdict" }]);
  });
  it("stores without notifying a different sound that arrives hours late", async () => {
    await send([message(0, 3 * 3_600_000, 1)]);
    expect(await stored()).toHaveLength(1);
    expect(await events()).toEqual([]);
  });
  it("still notifies the recent one when it arrives behind older ones", async () => {
    await send([message(0, 86_400_000, 1), message(1, 60_000, 1)]);
    expect(await events()).toEqual([{ kind: "verdict" }]);
  });
  it("shows the message to the hive's owner and to nobody else", async () => {
    await send([message(0)]);
    for (const [user, expected] of [[KEEPER, 1], [OTHER, 0]] as const) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
      await db.exec("set role authenticated");
      expect((await db.query("select 1 from public.edge_verdicts")).rows).toHaveLength(expected);
      await db.exec("reset role");
    }
  });
  it.each(["anon", "authenticated"])("keeps keys and budgets away from %s", async (role) => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [KEEPER]);
    await db.exec(`set role ${role}`);
    for (const sql of [
      "select * from public.node_keys",
      `select public.node_take_budget('${EUI}',1)`,
    ]) {
      await db.exec("savepoint attempt");
      await expect(db.query(sql)).rejects.toMatchObject({ code: "42501" });
      await db.exec("rollback to savepoint attempt");
    }
  });
});
