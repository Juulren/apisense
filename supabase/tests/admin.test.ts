import type { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyMigration, createDatabase } from "./scaffold";

const BOSS = "00000000-0000-4000-8000-0000000000a1";
const HELPER = "00000000-0000-4000-8000-0000000000a2";
const KEEPER = "00000000-0000-4000-8000-0000000000a3";
const OTHER = "00000000-0000-4000-8000-0000000000a4";
const APIARY = "00000000-0000-4000-8000-0000000000b1";
const HIVE = "00000000-0000-4000-8000-0000000000c1";
const MIC = "00000000-0000-4000-8000-0000000000d1";
const EUI = "70b3d57ed00000a1";
const MIGRATION = "202611260001_admin_roles.sql";

let db: PGlite;

/** A request through the API from a signed-in user. */
async function asUser(id: string) {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec("set role authenticated");
}
async function asRole(role: "anon" | "service_role") {
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.query("select set_config('request.jwt.claim.role',$1,false)", [role]);
  await db.exec(`set role ${role}`);
}
/** A statement typed in the SQL editor: no API claims. */
async function asOwner() {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await db.query("select set_config('request.jwt.claim.role','',false)");
}
/** Runs a statement that must fail, and keeps the test's transaction usable. */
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
const roleOf = async (id: string) =>
  (await db.query<{ role: string }>("select role from public.app_roles where user_id=$1", [id])).rows[0]?.role;

/** The one-off statement of the plan, as written there, for one address. */
async function assignment(email: string) {
  const plan = await readFile(new URL("../../docs/PLAN_ADMIN_APIARIOS.md", import.meta.url), "utf8");
  const sql = plan.match(/```sql\n(do \$\$[\s\S]*?end \$\$;)\n```/)?.[1];
  if (!sql) throw new Error("El plan ya no trae la consulta de asignación");
  return sql.replace("<correo>", email);
}

beforeAll(async () => {
  db = await createDatabase(MIGRATION);
  // These two existed before the roles did.
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values ($1,'jefa@ejemplo.test',now()),($2,'ayuda@ejemplo.test',now())",
    [BOSS, HELPER],
  );
  await applyMigration(db, MIGRATION);
  await db.query(
    `insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
       ($1,'apicultora@ejemplo.test',now(),'{"display_name":"Carla","role":"superadmin","can_view":true}'),
       ($2,'otro@ejemplo.test',null,'{}')`,
    [KEEPER, OTHER],
  );
  await db.exec(await assignment("JEFA@ejemplo.test"));
  await db.query("insert into public.apiaries(id,user_id,name,latitude,longitude) values ($1,$2,'El Roble',20.5,-89.3)", [APIARY, KEEPER]);
  await db.query("insert into public.hives(id,apiary_id,code) values ($1,$2,'Colmena 01')", [HIVE, APIARY]);
  await db.query("insert into public.lora_nodes(dev_eui,claim_hash,owner) values ($1,$2,$3)", [EUI, "a".repeat(64), KEEPER]);
  await db.query(
    "insert into public.iot_microphones(id,hive_id,mac_address,firmware_version,battery_level,sampling_rate_hz,is_online,dev_eui) values ($1,$2,'LORA-0000A1','lorawan',0,16000,0,$3)",
    [MIC, HIVE, EUI],
  );
  await db.query(
    `insert into public.edge_verdicts(id,hive_id,device_id,recorded_at,source,format_version,class_map_version,class_code,confidence,flags)
       values (gen_random_uuid(),$1,$2,now()-interval '1 hour','lora',1,1,0,0.9,0),(gen_random_uuid(),$1,$2,now(),'lora',1,1,1,0.7,8)`,
    [HIVE, MIC],
  );
  await db.query(
    "insert into public.inspections(id,hive_id,inspected_at,notes,tags_json,queen_seen) values (gen_random_uuid(),$1,now(),'nota privada','[]',0)",
    [HIVE],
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

describe("every account is a normal user", () => {
  it("gives a row to the accounts that already existed and to each new one", async () => {
    expect(await roleOf(HELPER)).toBe("user");
    expect(await roleOf(OTHER)).toBe("user");
  });
  it("ignores what the sign-up form claims about roles", async () => {
    const row = await db.query("select role, can_view from public.app_roles where user_id=$1", [KEEPER]);
    expect(row.rows).toEqual([{ role: "user", can_view: false }]);
  });
  it("still registers the account if the role cannot be written", async () => {
    await db.exec("alter table public.app_roles add constraint rota check (false) not valid");
    const id = "00000000-0000-4000-8000-0000000000a9";
    await db.query("insert into auth.users(id,email) values ($1,'nueva@ejemplo.test')", [id]);
    expect((await db.query("select 1 from auth.users where id=$1", [id])).rows).toHaveLength(1);
    expect(await roleOf(id)).toBeUndefined();
  });
});

describe("naming the superadministrator", () => {
  it("was done by the statement written in the plan, for the confirmed account only", async () => {
    expect(await roleOf(BOSS)).toBe("superadmin");
    for (const email of ["nadie@ejemplo.test", "otro@ejemplo.test"])
      expect((await refused(await assignment(email))).message).toContain("cuentas cambiadas = 0");
  });
  it("allows only one", async () => {
    const error = await refused("update public.app_roles set role='superadmin' where user_id=$1", [HELPER]);
    expect(error.code).toBe("23505");
  });
});

describe("the superadministrator cannot be destroyed", () => {
  it("refuses to delete the role, empty the table or delete the account, even from the SQL editor", async () => {
    for (const [sql, params, message] of [
      ["delete from public.app_roles where user_id=$1", [BOSS], "no se puede borrar"],
      ["truncate public.app_roles", [], "no se puede vaciar"],
      ["delete from auth.users where id=$1", [BOSS], "no se puede borrar"],
    ] as const) {
      const error = await refused(sql, [...params]);
      expect(error).toMatchObject({ code: "42501" });
      expect(error.message).toContain(message);
    }
    expect(await roleOf(BOSS)).toBe("superadmin");
  });
  it("refuses the account wipe before touching any data", async () => {
    await db.query("insert into public.apiaries(id,user_id,name) values (gen_random_uuid(),$1,'De la jefa')", [BOSS]);
    await asRole("service_role");
    const flag = await db.query<{ p: boolean; q: boolean }>(
      "select public.is_protected_account($1) p, public.is_protected_account($2) q",
      [BOSS, KEEPER],
    );
    expect(flag.rows).toEqual([{ p: true, q: false }]);
    expect((await refused("select public.delete_account_data($1)", [BOSS])).code).toBe("42501");
    await asOwner();
    expect((await db.query("select 1 from public.apiaries where user_id=$1", [BOSS])).rows).toHaveLength(1);
  });
  it("cannot be changed through the API, not even by itself or the service key", async () => {
    await asUser(BOSS);
    await refused("update public.app_roles set role='user' where user_id=$1", [BOSS]);
    await refused("delete from public.app_roles where user_id=$1", [BOSS]);
    expect((await refused("select public.admin_set_access($1,'user')", [BOSS])).message).toContain("no se cambia");
    await asOwner();
    await asRole("service_role");
    await refused("update public.app_roles set role='user' where user_id=$1", [BOSS]);
    await asOwner();
    expect(await roleOf(BOSS)).toBe("superadmin");
  });
  // The table grants alone would also refuse these, so the guard is tried here
  // with full table rights and only the API's claims set, as PostgREST sets them.
  it("is held by the guard itself whenever a request comes through the API", async () => {
    for (const [name, value] of [
      ["request.jwt.claims", '{"role":"service_role"}'],
      ["request.jwt.claim.sub", HELPER],
      ["request.jwt.claim.role", "service_role"],
    ] as const) {
      await db.query("select set_config($1,$2,true)", [name, value]);
      for (const [sql, params] of [
        ["update public.app_roles set role='user' where user_id=$1", [BOSS]],
        ["update public.app_roles set user_id=gen_random_uuid() where user_id=$1", [BOSS]],
        ["update public.app_roles set role='superadmin' where user_id=$1", [HELPER]],
      ] as const)
        expect((await refused(sql, [...params])).message).toContain("no se cambia desde la app");
      // Anything else about its row stays possible.
      await db.query("update public.app_roles set updated_by=null where user_id=$1", [BOSS]);
      await db.query("select set_config($1,'',true)", [name]);
    }
    expect(await roleOf(BOSS)).toBe("superadmin");
  });
  it("cannot be left without one, but can be handed over in one transaction", async () => {
    await db.exec("savepoint alone");
    await db.query("update public.app_roles set role='user' where user_id=$1", [BOSS]);
    await expect(db.exec("set constraints all immediate")).rejects.toMatchObject({ code: "23514" });
    await db.exec("rollback to savepoint alone");
    await db.query("update public.app_roles set role='user' where user_id=$1", [BOSS]);
    await db.query("update public.app_roles set role='superadmin' where user_id=$1", [HELPER]);
    await db.exec("set constraints all immediate");
    expect(await roleOf(HELPER)).toBe("superadmin");
    // The former holder can now be removed like anyone else.
    await db.query("delete from auth.users where id=$1", [BOSS]);
  });
});

describe("normal users and visitors", () => {
  it("see only their own role and can change nothing", async () => {
    await asUser(KEEPER);
    const mine = await db.query("select user_id, role from public.app_roles");
    expect(mine.rows).toEqual([{ user_id: KEEPER, role: "user" }]);
    await refused("update public.app_roles set role='admin', can_view=true where user_id=$1", [KEEPER]);
    await refused("insert into public.app_roles(user_id,role) values ($1,'admin')", [KEEPER]);
    await refused("delete from public.app_roles where user_id=$1", [KEEPER]);
    await refused("select * from public.admin_actions");
  });
  it("keep the history out of reach of the service key too", async () => {
    await asRole("service_role");
    for (const sql of [
      "select * from public.admin_actions",
      `insert into public.admin_actions(actor,action) values ('${BOSS}','inventada')`,
      "delete from public.admin_actions",
    ])
      expect((await refused(sql)).code).toBe("42501");
  });
  it("are refused by every administration function and helper", async () => {
    const calls = [
      "select * from public.admin_list_users()",
      `select public.admin_user_detail('${BOSS}')`,
      `select public.admin_set_access('${KEEPER}','admin',true,true,true)`,
      "select public.require_admin('view')",
      `select public.is_protected_account('${BOSS}')`,
      `select public.delete_account_data('${HELPER}')`,
      "select public.mask_email('a@b.co')",
    ];
    await asUser(KEEPER);
    for (const sql of calls) expect((await refused(sql)).code).toBe("42501");
    await asOwner();
    await asRole("anon");
    for (const sql of calls) expect((await refused(sql)).code).toBe("42501");
  });
});

describe("administrators", () => {
  const grant = async (view: boolean, apiaries = false, nodes = false) => {
    await asUser(BOSS);
    await db.query("select public.admin_set_access($1,'admin',$2,$3,$4)", [HELPER, view, apiaries, nodes]);
    await asOwner();
  };
  it("can do nothing without the permission to look, whatever else was ticked", async () => {
    await grant(false, true, true);
    const row = await db.query("select role, can_view, can_manage_apiaries, can_manage_nodes from public.app_roles where user_id=$1", [HELPER]);
    expect(row.rows).toEqual([{ role: "admin", can_view: false, can_manage_apiaries: false, can_manage_nodes: false }]);
    await asUser(HELPER);
    await refused("select * from public.admin_list_users()");
  });
  it("see part of each address and cannot search by pieces of it", async () => {
    await grant(true);
    await asUser(HELPER);
    const all = await db.query<{ email: string }>("select email from public.admin_list_users()");
    expect(all.rows).toHaveLength(4);
    for (const row of all.rows) expect(row.email).toMatch(/^.•••@ejemplo\.test$/);
    const find = async (q: string) => (await db.query("select user_id from public.admin_list_users($1)", [q])).rows.length;
    expect(await find("apicul")).toBe(0);
    expect(await find("apicultora@ejemplo.test")).toBe(1);
    expect(await find("carl")).toBe(1);
    const detail = await db.query<{ d: { user: { email: string; permissions: unknown } } }>("select public.admin_user_detail($1) d", [KEEPER]);
    expect(detail.rows[0]!.d.user.email).toBe("a•••@ejemplo.test");
    expect(detail.rows[0]!.d.user.permissions).toBeNull();
    await refused("select public.admin_set_access($1,'admin',true,true,true)", [KEEPER]);
  });
  it("lose access at the next call once the superadministrator takes it away", async () => {
    await grant(true);
    await asUser(HELPER);
    await db.query("select * from public.admin_list_users()");
    await asOwner();
    await asUser(BOSS);
    await db.query("select public.admin_set_access($1,'user',true,true,true)", [HELPER]);
    await asOwner();
    await asUser(HELPER);
    await refused("select * from public.admin_list_users()");
  });
  it("leave a record of every change of permissions", async () => {
    await grant(true, false, true);
    const log = await db.query<{ actor: string; target_user: string; details: { before: { role: string }; after: { role: string; can_manage_nodes: boolean } } }>(
      "select actor, target_user, details from public.admin_actions",
    );
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ actor: BOSS, target_user: HELPER });
    expect(log.rows[0]!.details.before.role).toBe("user");
    expect(log.rows[0]!.details.after).toMatchObject({ role: "admin", can_manage_nodes: true });
    // The history never stops an account from being deleted.
    await db.query("delete from auth.users where id=$1", [HELPER]);
  });
  it("cannot grant the superadministrator role or touch an unknown account", async () => {
    await asUser(BOSS);
    expect((await refused("select public.admin_set_access($1,'superadmin')", [HELPER])).code).toBe("22023");
    expect((await refused("select public.admin_set_access(gen_random_uuid(),'admin',true)")).code).toBe("P0002");
  });
});

describe("what the superadministrator sees", () => {
  it("lists every account with full addresses and what each one has", async () => {
    await asUser(BOSS);
    const rows = await db.query("select * from public.admin_list_users('apicul')");
    expect(rows.rows).toEqual([
      { user_id: KEEPER, display_name: "Carla", email: "apicultora@ejemplo.test", role: "user", apiary_count: 1, hive_count: 1 },
    ]);
    const first = await db.query("select user_id from public.admin_list_users(null, 1)");
    expect(first.rows).toEqual([{ user_id: BOSS }]);
  });
  it("opens a user's apiaries, hives and microphone node with its last message", async () => {
    await asUser(BOSS);
    const result = await db.query<{ d: Record<string, unknown> }>("select public.admin_user_detail($1) d", [KEEPER]);
    const detail = result.rows[0]!.d;
    expect(detail.apiaries).toMatchObject([
      { id: APIARY, name: "El Roble", hives: [{ id: HIVE, code: "Colmena 01", microphones: [
        { id: MIC, dev_eui: EUI, firmware_version: "lorawan", sampling_rate_hz: 16000, registered: true, last_message: { class_code: 1, flags: 8 } },
      ] }] },
    ]);
    const text = JSON.stringify(detail);
    for (const secret of ["nota privada", "latitude", "20.5", "claim_hash", "a".repeat(64)])
      expect(text).not.toContain(secret);
  });
  it("leaves out what was removed", async () => {
    await db.query("update public.hives set deleted_at=now() where id=$1", [HIVE]);
    await asUser(BOSS);
    const result = await db.query<{ d: { apiaries: { hives: unknown[] }[] } }>("select public.admin_user_detail($1) d", [KEEPER]);
    expect(result.rows[0]!.d.apiaries[0]!.hives).toEqual([]);
  });
  it("gets no wider access to the tables: the phone still downloads only its own", async () => {
    await asUser(BOSS);
    for (const table of ["apiaries", "hives", "iot_microphones", "edge_verdicts", "inspections"])
      expect((await db.query(`select 1 from public.${table}`)).rows).toEqual([]);
  });
});
