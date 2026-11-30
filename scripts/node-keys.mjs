// Keys of the nodes that reach the internet by themselves (docs/PLAN_NODO_SOLAR.md).
// Run it yourself, in your own terminal: a new key is shown once and never stored.
//
//   node scripts/node-keys.mjs id 24:6F:28:AA:BB:CC          the node's 16-digit id from its MAC
//   node scripts/node-keys.mjs crear <id>     --yes-change-real-supabase
//   node scripts/node-keys.mjs cambiar <id>   --yes-change-real-supabase
//   node scripts/node-keys.mjs anular <id>    --yes-change-real-supabase
//   node scripts/node-keys.mjs faltantes <id>                 message numbers that did not arrive
//   node scripts/node-keys.mjs guardar-huella <id> <sha256>   used by tools/edge-ai/configurar_nodo_wifi.cmd
//
// Only the SHA-256 of a key goes to Supabase, through the already linked Supabase CLI.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CONFIRM = "--yes-change-real-supabase";
export const MARK = "NODEKEY_OK";
// Joined by the database, so the mark is never in the statement itself: a CLI that
// echoed the statement could not make a failed save look done.
const RETURN_MARK = "'NODEKEY' || '_OK' as marca";

/** The id goes into SQL text, so nothing but 16 hexadecimal digits gets through. */
export function nodeId(text) {
  const id = String(text ?? "").toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(id))
    throw new Error("El id del nodo son 16 dígitos hexadecimales");
  return id;
}

/** The usual 64-bit form of a 48-bit MAC: FFFE in the middle. */
export function nodeIdFromMac(mac) {
  const hex = String(mac ?? "").replace(/[:-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{12}$/.test(hex))
    throw new Error("La dirección MAC son 12 dígitos hexadecimales");
  return `${hex.slice(0, 6)}fffe${hex.slice(6)}`;
}

export const newKey = () => randomBytes(32).toString("hex");
export const keyHash = (key) => createHash("sha256").update(key).digest("hex");

function checkedHash(hash) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Huella inválida");
  return hash;
}

// None of these touches lora_nodes or iot_microphones: a key does not decide who
// owns a node or which hive it is in.
export const createSql = (id, hash) =>
  `insert into public.node_keys(dev_eui, key_hash) values ('${nodeId(id)}', '${checkedHash(hash)}')
on conflict (dev_eui) do nothing returning ${RETURN_MARK};`;
export const changeSql = (id, hash) =>
  `update public.node_keys set key_hash = '${checkedHash(hash)}', changed_at = now(), revoked_at = null
where dev_eui = '${nodeId(id)}' returning ${RETURN_MARK};`;
/** Creates or replaces: what the setup wizard uses, which makes the key itself and never shows it. */
export const saveSql = (id, hash) =>
  `insert into public.node_keys(dev_eui, key_hash) values ('${nodeId(id)}', '${checkedHash(hash)}')
on conflict (dev_eui) do update set key_hash = excluded.key_hash, changed_at = now(), revoked_at = null
returning ${RETURN_MARK};`;
export const revokeSql = (id) =>
  `update public.node_keys set revoked_at = coalesce(revoked_at, now()), changed_at = now()
where dev_eui = '${nodeId(id)}' returning ${RETURN_MARK};`;

// Read only. Per start of the node: how many messages arrived and which numbers are
// missing between the first and the last. It looks at 29 days because older
// "usual sound" rows are deleted after 30 and would look like losses. What was
// lost after a start's last message cannot be seen here.
export const missingSql = (id) => `with m as (
  select split_part(dedupe_key, ':', 3)::bigint as arranque, uplink_counter as numero, recorded_at
  from public.edge_verdicts
  where dedupe_key like 'node:${nodeId(id)}:%' and recorded_at >= now() - interval '29 days'
), b as (
  select arranque, count(distinct numero) as recibidos, min(numero) as primero, max(numero) as ultimo,
         min(recorded_at) as desde, max(recorded_at) as hasta
  from m group by arranque
)
select b.arranque, b.desde, b.hasta, b.primero, b.ultimo, b.recibidos,
       b.ultimo - b.primero + 1 - b.recibidos as faltan,
       (select string_agg(h.n::text, ',') from (
          select g as n from generate_series(b.primero, least(b.ultimo, b.primero + 100000)) g
          where not exists (select 1 from m where m.arranque = b.arranque and m.numero = g)
          order by g limit 50) h) as huecos
from b order by b.desde;`;

/** Runs one statement on the linked project with the Supabase CLI. */
function linkedQuery(sql) {
  const root = join(fileURLToPath(import.meta.url), "..", "..");
  const cli = createRequire(import.meta.url).resolve("supabase/dist/supabase.js");
  const folder = mkdtempSync(join(tmpdir(), "node-keys-"));
  const file = join(folder, "consulta.sql");
  try {
    writeFileSync(file, sql, "utf8");
    const r = spawnSync(
      process.execPath,
      [cli, "db", "query", "--linked", "--output", "json", "--file", file],
      { cwd: root, encoding: "utf8" },
    );
    return { ok: r.status === 0, output: `${r.stdout ?? ""}`, error: `${r.stderr ?? ""}` };
  } finally {
    // Exactly the one file written above and its folder, which is then empty.
    unlinkSync(file);
    rmdirSync(folder);
  }
}

const USAGE =
  "Uso: node scripts/node-keys.mjs id <MAC> | crear|cambiar|anular <id> " +
  `${CONFIRM} | faltantes <id>`;

export function run(
  argv,
  { query = linkedQuery, print = console.log, isTerminal = Boolean(process.stdout.isTTY), makeKey = newKey } = {},
) {
  const confirmed = argv.includes(CONFIRM);
  const [command, target, hash] = argv.filter((a) => a !== CONFIRM);
  if (command === "id") {
    print(nodeIdFromMac(target));
    return 0;
  }
  if (command === "faltantes") {
    const r = query(missingSql(target));
    print(r.ok ? r.output : `No se pudo consultar.\n${r.error}`);
    return r.ok ? 0 : 1;
  }
  if (!["crear", "cambiar", "anular", "guardar-huella"].includes(command)) {
    print(USAGE);
    return 2;
  }
  const id = nodeId(target);
  if (!confirmed) {
    print(`No se envió nada. Esto cambia tu Supabase real: repite el comando con ${CONFIRM}`);
    return 2;
  }
  if (command === "anular") {
    const r = query(revokeSql(id));
    if (r.ok && r.output.includes(MARK)) {
      print(`Clave del nodo ${id} anulada. El nodo sigue vinculado a su colmena.`);
      return 0;
    }
    print(r.ok ? "Ese nodo no tiene clave; no cambió nada." : `No se pudo anular.\n${r.error}`);
    return 1;
  }
  if (command === "guardar-huella") {
    // No key passes through here, only its fingerprint.
    const r = query(saveSql(id, hash ?? ""));
    if (r.ok && r.output.includes(MARK)) {
      print(`Huella de la clave del nodo ${id} guardada.`);
      return 0;
    }
    print(`No se pudo guardar la huella.
${r.error}`);
    return 1;
  }
  // Before touching anything: a key printed into a log or a chat is not secret.
  if (!isTerminal) {
    print("No se envió nada: la clave solo se muestra en una terminal, no en un archivo ni en otro programa.");
    return 2;
  }
  const key = makeKey();
  const r = query((command === "crear" ? createSql : changeSql)(id, keyHash(key)));
  if (!r.ok) {
    print(`No se pudo guardar la clave. Si hay duda de si se guardó, usa «cambiar».\n${r.error}`);
    return 1;
  }
  if (!r.output.includes(MARK)) {
    print(
      command === "crear"
        ? "Ese nodo ya tiene clave; no cambió nada. Para reemplazarla usa «cambiar»."
        : "Ese nodo no tiene clave; no cambió nada. Usa «crear».",
    );
    return 1;
  }
  print(`Clave del nodo ${id}. Se muestra una sola vez; no la pegues en ningún chat:\n${key}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
