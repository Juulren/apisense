import { describe, expect, it } from "vitest";
import {
  listBugReports,
  resolveBugReport,
  sendBugReport,
  type ReportClient,
} from "./BugReports";

function server(answer: { data?: unknown; error?: unknown } | Error = {}) {
  const calls: [string, Record<string, unknown>][] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push([fn, args]);
      if (answer instanceof Error) throw answer;
      return { data: answer.data ?? null, error: answer.error ?? null };
    },
    from: () => {
      throw new Error("no se usa");
    },
  };
  return { client: client as ReportClient & never, calls };
}

describe("reporting a problem from the app", () => {
  it("sends the trimmed text with the version and the phone", async () => {
    const s = server();
    await sendBugReport(s.client, "  El mapa no carga  ", "0.4.3", "Android 15");
    expect(s.calls).toEqual([
      ["submit_bug_report", { p_message: "El mapa no carga", p_app_version: "0.4.3", p_device: "Android 15" }],
    ]);
  });
  it("asks nothing of the server for a text too short or too long", async () => {
    const s = server();
    for (const text of ["", "   corto  ", "x".repeat(1001)])
      await expect(sendBugReport(s.client, text, "", "")).rejects.toThrow("entre 10 y 1000");
    expect(s.calls).toEqual([]);
  });
  it("says what happened in plain words", async () => {
    const text = "El mapa no carga";
    const send = (answer: Parameters<typeof server>[0]) => sendBugReport(server(answer).client, text, "", "");
    await expect(send({ error: { code: "AP004" } })).rejects.toThrow("10 reportes en un día");
    await expect(send({ error: { code: "PGRST202" } })).rejects.toThrow("todavía no están disponibles");
    await expect(send(new TypeError("Network request failed"))).rejects.toThrow("Sin conexión");
    await expect(send({ error: { code: "XX000", message: "detalle interno" } })).rejects.toThrow("Tu texto sigue aquí");
    await expect(sendBugReport(null, text, "", "")).rejects.toThrow("Necesitas internet");
  });
  it("lists and marks reports through the server's own functions", async () => {
    const s = server({ data: [] });
    await expect(listBugReports(s.client)).resolves.toEqual([]);
    await resolveBugReport(s.client, "abc", true);
    expect(s.calls.map(([fn]) => fn)).toEqual(["admin_list_bug_reports", "admin_resolve_bug_report"]);
    await expect(listBugReports(server({ error: { code: "42501" } }).client)).rejects.toThrow("No tienes permiso");
  });
});
