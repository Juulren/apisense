import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "./scaffold";

const BOSS = "00000000-0000-4000-8000-0000000000a1";
const HELPER = "00000000-0000-4000-8000-0000000000a2";
const KEEPER = "00000000-0000-4000-8000-0000000000a3";
const TEXT = "El mapa no carga cuando abro la ubicación.";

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
/** Runs a statement that must fail, and keeps the test's transaction usable. */
async function refused(sql: string, params: unknown[] = []) {
  await db.exec("savepoint attempt");
  try {
    await db.query(sql, params);
  } catch (error) {
    await db.exec("rollback to savepoint attempt");
    return error as { code: string };
  }
  await db.exec("release savepoint attempt");
  throw new Error(`Debió rechazarse: ${sql}`);
}
const submit = (message: string, version = "0.4.3", device = "Android 15") =>
  db.query<{ id: string }>("select public.submit_bug_report($1,$2,$3) as id", [message, version, device]);
const list = () =>
  db.query<{ id: string; email: string; message: string; app_version: string; device: string; resolved_at: string | null }>(
    "select * from public.admin_list_bug_reports()",
  );

beforeAll(async () => {
  db = await createDatabase();
  await db.query(
    `insert into auth.users(id,email,email_confirmed_at) values
       ($1,'jefa@ejemplo.test',now()),($2,'ayuda@ejemplo.test',now()),($3,'apicultora@ejemplo.test',now())`,
    [BOSS, HELPER, KEEPER],
  );
  await db.query("update public.app_roles set role='superadmin' where user_id=$1", [BOSS]);
  await db.query(
    "update public.app_roles set role='admin', can_view=true, can_manage_apiaries=true, can_manage_nodes=true where user_id=$1",
    [HELPER],
  );
  // Building a database takes longer than the default when every test file runs at once.
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(() => db.exec("begin"));
afterEach(async () => {
  await db.exec("rollback");
  await asOwner();
});

describe("reporting a problem", () => {
  it("saves the account's report, trimmed, and only the superadministrator reads it", async () => {
    await asUser(KEEPER);
    await submit(`  \n ${TEXT} \n `, "0.4.3".padEnd(40, "x"), "d".repeat(200));
    await asUser(BOSS);
    const { rows } = await list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "apicultora@ejemplo.test", message: TEXT, resolved_at: null });
    expect(rows[0]!.app_version).toHaveLength(20);
    expect(rows[0]!.device).toHaveLength(80);
  });
  it("refuses the list and the change to everyone else, an administrator included", async () => {
    await asUser(KEEPER);
    const { rows } = await submit(TEXT);
    for (const id of [KEEPER, HELPER]) {
      await asUser(id);
      expect((await refused("select * from public.admin_list_bug_reports()")).code).toBe("42501");
      expect((await refused("select public.admin_resolve_bug_report($1,true)", [rows[0]!.id])).code).toBe("42501");
    }
  });
  it("lets nobody touch the table directly, signed in or not", async () => {
    await asUser(KEEPER);
    await submit(TEXT);
    for (const sql of [
      "select * from public.bug_reports",
      "update public.bug_reports set resolved_at=now()",
      "delete from public.bug_reports",
      `insert into public.bug_reports(user_id,message) values ('${BOSS}','${TEXT}')`,
    ])
      expect((await refused(sql)).code).toBe("42501");
    await asOwner();
    await db.exec("set role anon");
    for (const sql of [
      "select * from public.bug_reports",
      "select public.submit_bug_report('un texto cualquiera')",
      "select * from public.admin_list_bug_reports()",
    ])
      expect((await refused(sql)).code).toBe("42501");
  });
  it("refuses a text that says nothing or too much", async () => {
    await asUser(KEEPER);
    for (const message of ["", "   corto   ", "x".repeat(1001)])
      expect((await refused("select public.submit_bug_report($1)", [message])).code).toBe("22023");
    await submit("x".repeat(1000));
  });
  it("takes ten a day from one account and no more, without touching others", async () => {
    await asUser(KEEPER);
    for (let i = 0; i < 10; i++) await submit(`${TEXT} ${i}`);
    expect((await refused("select public.submit_bug_report($1)", [TEXT])).code).toBe("AP004");
    await asUser(HELPER);
    await submit(TEXT);
    await asOwner();
    await db.query("update public.bug_reports set created_at = now() - interval '25 hours' where user_id=$1", [KEEPER]);
    await asUser(KEEPER);
    await submit(TEXT);
  });
  it("marks one attended and back, pending ones first", async () => {
    await asUser(KEEPER);
    const first = (await submit(`${TEXT} uno`)).rows[0]!.id;
    await submit(`${TEXT} dos`);
    await asUser(BOSS);
    await db.query("select public.admin_resolve_bug_report($1,true)", [first]);
    let rows = (await list()).rows;
    expect(rows.map((r) => r.resolved_at === null)).toEqual([true, false]);
    await db.query("select public.admin_resolve_bug_report($1,false)", [first]);
    rows = (await list()).rows;
    expect(rows.every((r) => r.resolved_at === null)).toBe(true);
    expect((await refused("select public.admin_resolve_bug_report(gen_random_uuid(),true)")).code).toBe("P0002");
  });
  it("goes away with its account", async () => {
    await asUser(KEEPER);
    await submit(TEXT);
    await asOwner();
    await db.query("delete from auth.users where id=$1", [KEEPER]);
    expect((await db.query("select * from public.bug_reports")).rows).toHaveLength(0);
  });
});
