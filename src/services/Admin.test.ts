import { describe, expect, it, vi } from "vitest";
import {
  adminError,
  adminNodeStatus,
  canDo,
  canView,
  computerLines,
  countsText,
  linkNode,
  NodeConflict,
  renameAnyHive,
  listUsers,
  myAccess,
  NO_ACCESS,
  normalized,
  setAccess,
  userTitle,
  type Access,
  type AdminClient,
  type AdminHive,
  type AdminMessage,
} from "./Admin";

const access = (over: Partial<Access>): Access => ({ ...NO_ACCESS, ...over });
const client = (reply: { data: unknown; error: unknown }) => {
  const rpc = vi.fn(async () => reply);
  const maybeSingle = vi.fn(async () => reply);
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { rpc, from, select, eq, port: { rpc, from } as unknown as AdminClient };
};

describe("what is shown", () => {
  it("shows administration to the superadministrator and to admins who may look", () => {
    expect(canView(NO_ACCESS)).toBe(false);
    expect(canView(access({ role: "admin" }))).toBe(false);
    expect(canView(access({ role: "admin", can_view: true }))).toBe(true);
    expect(canView(access({ role: "superadmin" }))).toBe(true);
    // A stray switch on a normal user shows nothing.
    expect(canView(access({ can_view: true }))).toBe(false);
  });
  it("needs each switch for its own task, except for the superadministrator", () => {
    const nodes = access({ role: "admin", can_view: true, can_manage_nodes: true });
    expect(canDo(nodes, "manage_nodes")).toBe(true);
    expect(canDo(nodes, "manage_apiaries")).toBe(false);
    expect(canDo(access({ role: "admin", can_manage_nodes: true }), "manage_nodes")).toBe(false);
    expect(canDo(access({ role: "superadmin" }), "manage_apiaries")).toBe(true);
  });
  it("turns the other switches off without the permission to look", () => {
    const all = { can_view: true, can_manage_apiaries: true, can_manage_nodes: true };
    expect(normalized("admin", { ...all, can_view: false })).toEqual({
      can_view: false, can_manage_apiaries: false, can_manage_nodes: false,
    });
    expect(normalized("user", all)).toEqual({
      can_view: false, can_manage_apiaries: false, can_manage_nodes: false,
    });
    expect(normalized("admin", all)).toEqual(all);
  });
});

describe("talking to the server", () => {
  it("reads only the caller's own role, and treats no row as a normal user", async () => {
    const c = client({ data: null, error: null });
    expect(await myAccess(c.port, "u1")).toEqual(NO_ACCESS);
    expect(c.from).toHaveBeenCalledWith("app_roles");
    expect(c.eq).toHaveBeenCalledWith("user_id", "u1");
  });
  it("sends the search trimmed, and none when it is blank", async () => {
    const c = client({ data: [], error: null });
    await listUsers(c.port, "  ana  ");
    await listUsers(c.port, "   ");
    expect(c.rpc.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      { p_search: "ana", p_limit: 50, p_offset: 0 },
      { p_search: null, p_limit: 50, p_offset: 0 },
    ]);
  });
  it("never sends switches that the role cannot have", async () => {
    const c = client({ data: null, error: null });
    await setAccess(c.port, "u2", "user", { can_view: true, can_manage_apiaries: true, can_manage_nodes: true });
    expect(c.rpc).toHaveBeenCalledWith("admin_set_access", {
      p_user: "u2", p_role: "user", p_can_view: false, p_can_manage_apiaries: false, p_can_manage_nodes: false,
    });
  });
  it("never shows the server's technical text", async () => {
    expect(adminError({ code: "42501", message: "permission denied for function x" }).message).toBe(
      "No tienes permiso para esto.",
    );
    expect(adminError({ code: "P0002" }).message).toContain("Ya no existe");
    expect(adminError(new TypeError("Network request failed")).message).toContain("necesita internet");
    expect(adminError({ message: 'relation "app_roles" does not exist' }).message).toBe(
      "No se pudo completar. Inténtalo de nuevo.",
    );
    const failing = client({ data: null, error: { message: "boom: secret table" } });
    await expect(listUsers(failing.port, "")).rejects.toThrow("No se pudo completar");
    await expect(listUsers(null, "")).rejects.toThrow("necesita conexión");
  });
});

describe("what a hive shows", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  const message = (over: Partial<AdminMessage> = {}): AdminMessage => ({
    recorded_at: "2026-11-26T11:48:00Z", class_code: 0, confidence: 0.9,
    temperature_c: null, battery_v: null, flags: 0, ...over,
  });
  const hive = (last: AdminMessage | null | undefined): AdminHive => ({
    id: "h", code: "Uno",
    microphones: last === undefined ? [] : [
      { id: "m", dev_eui: "70b3d57ed0000001", firmware_version: "lorawan", sampling_rate_hz: 16000, registered: true, last_message: last },
    ],
  });
  it("says whether there is a node and what it last said", () => {
    expect(adminNodeStatus(hive(undefined), now).label).toBe("Sin nodo");
    expect(adminNodeStatus(hive(null), now).label).toBe("Esperando");
    expect(adminNodeStatus(hive(message()), now)).toEqual({
      label: "Sonido habitual", tone: "green", detail: "Último mensaje hace 12 min",
    });
    expect(adminNodeStatus(hive(message({ class_code: 1 })), now).label).toBe("Sonido diferente");
    expect(adminNodeStatus(hive(message({ class_code: 1, flags: 8 })), now).label).toBe("Aún no juzga");
  });
  it("does not let an old message speak for the hive", () => {
    expect(adminNodeStatus(hive(message({ recorded_at: "2026-11-26T08:00:00Z" })), now).label).toBe(
      "Sin reportar",
    );
  });
  it("names accounts and counts in plain words", () => {
    expect(userTitle({ display_name: "  " })).toBe("Sin nombre");
    expect(countsText(0, 0)).toBe("sin apiarios");
    expect(countsText(1, 1)).toBe("1 apiario · 1 colmena");
    expect(countsText(2, 11)).toBe("2 apiarios · 11 colmenas");
  });
});

describe("configuring a node", () => {
  it("asks the server to link, and only insists when told to", async () => {
    const c = client({ data: "mic", error: null });
    await linkNode(c.port, "h1", "70b3d57ed00000a1");
    await linkNode(c.port, "h1", "70b3d57ed00000a1", true);
    expect(c.rpc.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      { p_hive: "h1", p_dev_eui: "70b3d57ed00000a1", p_replace: false },
      { p_hive: "h1", p_dev_eui: "70b3d57ed00000a1", p_replace: true },
    ]);
  });
  it("tells a node in use apart from a real failure", async () => {
    for (const code of ["AP001", "AP002"])
      await expect(
        linkNode(client({ data: null, error: { code, message: "x" } }).port, "h", "e"),
      ).rejects.toBeInstanceOf(NodeConflict);
    const taken = client({ data: null, error: { code: "AP003" } });
    await expect(renameAnyHive(taken.port, "h", "Uno")).rejects.toThrow("ya existe");
    expect(adminError({ code: "22023" })).not.toBeInstanceOf(NodeConflict);
  });
  it("writes the two lines the computer needs, and no secret", () => {
    const lines = computerLines("https://ejemplo.supabase.co/", "70b3d57ed00000a1");
    expect(lines).toBe(
      "set UPLINK_URL=https://ejemplo.supabase.co/functions/v1/lora-uplink\nset DEV_EUI=70b3d57ed00000a1",
    );
    expect(lines).not.toMatch(/secret|key|token/i);
  });
});
