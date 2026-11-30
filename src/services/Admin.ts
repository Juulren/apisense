import { SILENT_AFTER_MS } from "./NodeStatus";
import { ageText, isLearning, nodeWarnings } from "./EdgeVerdicts";
import type { EdgeVerdict } from "../db/types";

// Administration talks to the server's own functions, which check the role again
// on every call. Nothing here is kept on the phone: it is other people's data.

export type Role = "user" | "admin" | "superadmin";
export interface Permissions {
  can_view: boolean;
  can_manage_apiaries: boolean;
  can_manage_nodes: boolean;
}
export interface Access extends Permissions {
  role: Role;
}
export const NO_ACCESS: Access = {
  role: "user",
  can_view: false,
  can_manage_apiaries: false,
  can_manage_nodes: false,
};
export const roleLabels: Record<Role, string> = {
  user: "Usuario",
  admin: "Administrador",
  superadmin: "Superadministrador",
};

/** What is shown or hidden. The server decides what is allowed. */
export const canView = (a: Access) =>
  a.role === "superadmin" || (a.role === "admin" && a.can_view);
export const canDo = (a: Access, what: "manage_apiaries" | "manage_nodes") =>
  a.role === "superadmin" || (canView(a) && a[`can_${what}`]);

export interface AdminUser {
  user_id: string;
  display_name: string | null;
  email: string | null;
  role: Role;
  apiary_count: number;
  hive_count: number;
}
export interface AdminMessage {
  recorded_at: string;
  class_code: number;
  confidence: number;
  temperature_c: number | null;
  battery_v: number | null;
  flags: number;
}
export interface AdminMicrophone {
  id: string;
  dev_eui: string | null;
  firmware_version: string;
  sampling_rate_hz: number;
  registered: boolean;
  last_message: AdminMessage | null;
}
export interface AdminHive {
  id: string;
  code: string;
  microphones: AdminMicrophone[];
}
export interface AdminApiary {
  id: string;
  name: string;
  hives: AdminHive[];
}
export interface AdminDetail {
  user: {
    id: string;
    display_name: string | null;
    email: string | null;
    role: Role;
    /** Only the superadministrator receives them. */
    permissions: Permissions | null;
  };
  apiaries: AdminApiary[];
}

type Result = PromiseLike<{ data: unknown; error: unknown }>;
export interface AdminClient {
  rpc(fn: string, args: Record<string, unknown>): Result;
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): Result };
    };
  };
}

/** The server stopped before taking a node from somewhere: ask, then insist. */
export class NodeConflict extends Error {}

const CONFLICTS: Record<string, string> = {
  AP001: "Ese nodo ya está en otra colmena o cuenta.",
  AP002: "Esta colmena ya tiene otro nodo.",
};

export const NO_PERMISSION = "No tienes permiso para esto.";

/** Says what happened without the server's technical text. */
export function adminError(error: unknown): Error {
  const e = (error ?? {}) as { code?: string; message?: string; name?: string };
  if (e.message === NEEDS_INTERNET) return new Error(NEEDS_INTERNET);
  const conflict = e.code ? CONFLICTS[e.code] : undefined;
  if (conflict) return new NodeConflict(conflict);
  if (e.code === "AP003") return new Error("Ese nombre ya existe en el apiario.");
  if (e.code === "22023") return new Error("Revisa lo que escribiste.");
  if (e.code === "42501") return new Error(NO_PERMISSION);
  if (e.code === "P0002") return new Error("Ya no existe. Actualiza la lista.");
  if (/network|failed to fetch|timed? ?out|AuthRetryable/i.test(`${e.name ?? ""} ${e.message ?? ""}`))
    return new Error("Sin conexión. La administración necesita internet.");
  return new Error("No se pudo completar. Inténtalo de nuevo.");
}

export const NEEDS_INTERNET = "La administración necesita conexión.";

async function call<T>(request: () => Result): Promise<T> {
  let result;
  try {
    result = await request();
  } catch (error) {
    throw adminError(error);
  }
  if (result.error) throw adminError(result.error);
  return result.data as T;
}
function need(client: AdminClient | null): AdminClient {
  if (!client) throw new Error(NEEDS_INTERNET);
  return client;
}

/** The caller's own role. An account without a row is a normal user. */
export async function myAccess(client: AdminClient | null, userId: string): Promise<Access> {
  const row = await call<Access | null>(() =>
    need(client)
      .from("app_roles")
      .select("role,can_view,can_manage_apiaries,can_manage_nodes")
      .eq("user_id", userId)
      .maybeSingle(),
  );
  return row ?? NO_ACCESS;
}

export const USERS_PAGE = 50;
export const listUsers = (client: AdminClient | null, search: string, limit = USERS_PAGE) =>
  call<AdminUser[]>(() =>
    need(client).rpc("admin_list_users", {
      p_search: search.trim() || null,
      p_limit: limit,
      p_offset: 0,
    }),
  );

export const userDetail = (client: AdminClient | null, userId: string) =>
  call<AdminDetail>(() => need(client).rpc("admin_user_detail", { p_user: userId }));

/** The last two switches only mean something with the first one on. */
export function normalized(role: "user" | "admin", p: Permissions): Permissions {
  const view = role === "admin" && p.can_view;
  return {
    can_view: view,
    can_manage_apiaries: view && p.can_manage_apiaries,
    can_manage_nodes: view && p.can_manage_nodes,
  };
}
export const setAccess = (
  client: AdminClient | null,
  userId: string,
  role: "user" | "admin",
  permissions: Permissions,
) => {
  const p = normalized(role, permissions);
  return call<null>(() =>
    need(client).rpc("admin_set_access", {
      p_user: userId,
      p_role: role,
      p_can_view: p.can_view,
      p_can_manage_apiaries: p.can_manage_apiaries,
      p_can_manage_nodes: p.can_manage_nodes,
    }),
  );
};

export const userTitle = (u: { display_name: string | null }) =>
  u.display_name?.trim() || "Sin nombre";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const countsText = (apiaries: number, hives: number) =>
  apiaries === 0
    ? "sin apiarios"
    : `${plural(apiaries, "apiario", "apiarios")} · ${plural(hives, "colmena", "colmenas")}`;

/** The hive's node: its microphone with a DevEUI, the most recently changed first. */
export const nodeOf = (hive: AdminHive) => hive.microphones.find((m) => m.dev_eui);

export interface AdminNodeStatus {
  label: string;
  tone: "green" | "amber" | "blue" | "neutral";
  detail: string | null;
}
/** The same words the owner sees, from the node's last message only. */
export function adminNodeStatus(hive: AdminHive, now = new Date()): AdminNodeStatus {
  const node = nodeOf(hive);
  if (!node) return { label: "Sin nodo", tone: "neutral", detail: null };
  const last = node.last_message;
  if (!last) return { label: "Esperando", tone: "blue", detail: "Esperando el primer mensaje" };
  const detail = `Último mensaje ${ageText(last.recorded_at, now)}`;
  if (now.getTime() - Date.parse(last.recorded_at) > SILENT_AFTER_MS)
    return { label: "Sin reportar", tone: "amber", detail };
  if (isLearning(last)) return { label: "Aún no juzga", tone: "blue", detail };
  return last.class_code === 0
    ? { label: "Sonido habitual", tone: "green", detail }
    : { label: "Sonido diferente", tone: "amber", detail };
}
export const messageWarnings = (m: AdminMessage) =>
  nodeWarnings(m as unknown as EdgeVerdict);

/** `devEui` already normalised. Throws NodeConflict unless `replace`. */
export const linkNode = (
  client: AdminClient | null,
  hiveId: string,
  devEui: string,
  replace = false,
) =>
  call<string>(() =>
    need(client).rpc("admin_link_node", {
      p_hive: hiveId,
      p_dev_eui: devEui,
      p_replace: replace,
    }),
  );
export const unlinkNode = (client: AdminClient | null, hiveId: string) =>
  call<null>(() => need(client).rpc("admin_unlink_node", { p_hive: hiveId }));
export const renameAnyHive = (
  client: AdminClient | null,
  hiveId: string,
  code: string,
) =>
  call<null>(() =>
    need(client).rpc("admin_rename_hive", { p_hive: hiveId, p_code: code }),
  );

/**
 * What goes in tools/edge-ai/data/nodo.cmd on the computer. Neither line is a
 * secret; the upload key is typed there and never passes through the app.
 */
export function computerLines(serverUrl: string, devEui: string) {
  return [
    `set UPLINK_URL=${serverUrl.replace(/\/+$/, "")}/functions/v1/lora-uplink`,
    `set DEV_EUI=${devEui}`,
  ].join("\n");
}
