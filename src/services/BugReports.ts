// "Reportar una falla": what a person writes goes to the server, where only the
// superadministrator reads it (migration 202611300001_bug_reports.sql).
import { adminError, type AdminClient } from "./Admin";

export const MIN_REPORT = 10;
export const MAX_REPORT = 1000;

export interface BugReport {
  id: string;
  created_at: string;
  email: string | null;
  display_name: string | null;
  message: string;
  app_version: string;
  device: string;
  resolved_at: string | null;
}

export const NEEDS_CONNECTION = "Necesitas internet para enviar el reporte.";
const NOT_SENT = "No se pudo enviar. Tu texto sigue aquí: inténtalo de nuevo.";

type Result = PromiseLike<{ data: unknown; error: unknown }>;
export interface ReportClient {
  rpc(fn: string, args: Record<string, unknown>): Result;
}

/** What to tell the person, without the server's technical text. */
export function reportError(error: unknown): Error {
  const e = (error ?? {}) as { code?: string; message?: string; name?: string };
  if (e.code === "AP004")
    return new Error("Ya enviaste 10 reportes en un día. Inténtalo mañana.");
  if (e.code === "22023")
    return new Error(`Escribe entre ${MIN_REPORT} y ${MAX_REPORT} caracteres.`);
  // The server does not have the function yet.
  if (e.code === "PGRST202" || e.code === "42883")
    return new Error("Los reportes todavía no están disponibles.");
  if (/network|failed to fetch|timed? ?out|AuthRetryable/i.test(`${e.name ?? ""} ${e.message ?? ""}`))
    return new Error(`Sin conexión. ${NEEDS_CONNECTION}`);
  return new Error(NOT_SENT);
}

export async function sendBugReport(
  client: ReportClient | null,
  message: string,
  appVersion: string,
  device: string,
) {
  const text = message.trim();
  if (text.length < MIN_REPORT || text.length > MAX_REPORT)
    throw reportError({ code: "22023" });
  if (!client) throw new Error(NEEDS_CONNECTION);
  let result;
  try {
    result = await client.rpc("submit_bug_report", {
      p_message: text,
      p_app_version: appVersion,
      p_device: device,
    });
  } catch (error) {
    throw reportError(error);
  }
  if (result.error) throw reportError(result.error);
}

async function asAdmin<T>(client: AdminClient | null, fn: string, args: Record<string, unknown>) {
  if (!client) throw adminError({ message: "sin cliente" });
  let result;
  try {
    result = await client.rpc(fn, args);
  } catch (error) {
    throw adminError(error);
  }
  if (result.error) throw adminError(result.error);
  return result.data as T;
}

export const listBugReports = (client: AdminClient | null) =>
  asAdmin<BugReport[]>(client, "admin_list_bug_reports", { p_limit: 100 });

export const resolveBugReport = (client: AdminClient | null, id: string, resolved: boolean) =>
  asAdmin<null>(client, "admin_resolve_bug_report", { p_report: id, p_resolved: resolved });
