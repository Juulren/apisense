import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

// The real migrations, in order. The summary cron one needs extensions that are
// not available here.
export const MIGRATIONS = [
  "202610200001_core.sql",
  "202610210001_summary_queue.sql",
  "202611020001_brood_cycles.sql",
  "202611090001_apiary_profile_observations.sql",
  "202611100001_edge_verdicts.sql",
  "202611110001_profiles.sql",
  "202611110002_delete_account_data.sql",
  "202611200001_alert_events_push.sql",
  "202611250001_alert_ignores_learning.sql",
  "202611260001_admin_roles.sql",
  "202611260002_admin_nodes.sql",
  "202611270001_node_keys.sql",
  "202611290001_revoke_node_keys.sql",
  "202611300001_bug_reports.sql",
];

export async function applyMigration(db: PGlite, name: string) {
  await db.exec(
    await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"),
  );
}

/**
 * A database with what Supabase provides, then the migrations before `stopBefore`
 * (all of them by default). Application tables, RLS and functions are the real ones.
 */
export async function createDatabase(stopBefore?: string) {
  const db = await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon,authenticated,service_role;
    -- As in Supabase: signed-in users may run new functions unless a migration says otherwise.
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
    grant usage on schema storage to authenticated;
    grant select,insert,update on storage.objects to authenticated;
    alter table storage.objects enable row level security;
  `);
  for (const migration of MIGRATIONS) {
    if (migration === stopBefore) break;
    await applyMigration(db, migration);
  }
  return db;
}
