import {
  bytesFromBase64,
  decodeEdgePayload,
  EdgePayloadError,
} from "./edgePayload.ts";
import type { VerdictInsert } from "./loraUplinkHandler.ts";

// Receives the messages of a hive node that reaches the internet by itself.
// Each node has its own key (only its SHA-256 is stored).
//
//   POST   x-node-id: 16 hex     x-node-key: 64 hex
//   { "messages": [ { "boot": 3, "seq": 41, "at": 1764200000, "data": "<8 bytes, base64>" } ] }
//
// `boot` counts the node's starts and `seq` the messages of one start; `at` is
// when the sound was measured (Unix seconds), never when it was sent.
//
// What the node does with the answer:
//   200 status "ok"             `results[i]` answers `messages[i]`: match them by position
//                               (a malformed one comes back without boot or seq). All are
//                               final: drop them.
//   200 "unknown_device"        the node is not linked to a hive: drop the batch
//   200 "ignored"               its hive was removed: drop the batch
//   400 / 413 / 401 / 429 / 5xx keep the batch and try again later, waiting longer each time.
//                               400 and 413 mean the batch was badly built (a firmware
//                               fault: 50 well formed messages fit), so log them.
export const MAX_MESSAGES = 50;
const MAX_BODY = 16_384;
// The node keeps about ten days; one more day covers a late retry.
export const MAX_AGE_MS = 11 * 86_400_000;
export const MAX_AHEAD_MS = 600_000;
const UINT32 = 0xffff_ffff;

export interface NodeUplinkDependencies {
  /** SHA-256 (hex) of the node's key, or null when it has none or it was revoked. */
  findKeyHash(devEui: string): Promise<string | null>;
  /** False when this node already sent too much. */
  takeBudget(devEui: string, messages: number): Promise<boolean>;
  findNode(devEui: string): Promise<{ id: string; hive_id: string } | null>;
  hiveIsLive(hiveId: string): Promise<boolean>;
  /** Stores the rows that are new, all or none; returns their dedupe keys. */
  insertVerdicts(rows: VerdictInsert[]): Promise<string[]>;
  newId?: () => string;
  now?: () => Date;
}

export interface MessageResult {
  boot: number | null;
  seq: number | null;
  status: "stored" | "duplicate" | "rejected";
  reason?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isUint32 = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= UINT32;

export async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
function sameText(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toRow(
  item: unknown,
  devEui: string,
  node: { id: string; hive_id: string },
  now: number,
  newId: () => string,
): { result: MessageResult; row?: VerdictInsert } {
  const record = isRecord(item) ? item : {};
  const boot = isUint32(record.boot) ? record.boot : null;
  const seq = isUint32(record.seq) ? record.seq : null;
  const reject = (reason: string) => ({
    result: { boot, seq, status: "rejected" as const, reason },
  });
  const { at, data } = record;
  if (boot === null || seq === null || !isUint32(at) || typeof data !== "string")
    return reject("shape");
  const measured = at * 1000;
  if (measured > now + MAX_AHEAD_MS) return reject("future");
  if (measured < now - MAX_AGE_MS) return reject("too_old");
  let uplink;
  try {
    uplink = decodeEdgePayload(bytesFromBase64(data));
  } catch (error) {
    if (error instanceof EdgePayloadError) return reject(error.code);
    throw error;
  }
  return {
    result: { boot, seq, status: "duplicate" },
    row: {
      id: newId(),
      hive_id: node.hive_id,
      device_id: node.id,
      recorded_at: new Date(measured).toISOString(),
      // The app, the alerts and the silent-node check count the node's messages by
      // this value, whatever carried them.
      source: "lora",
      format_version: uplink.formatVersion,
      class_map_version: uplink.classMapVersion,
      class_code: uplink.classCode,
      confidence: uplink.confidence,
      temperature_c: uplink.temperatureC,
      battery_v: uplink.batteryV,
      flags: uplink.flags,
      uplink_counter: seq,
      // The time is part of the key: a node whose flash was erased starts counting
      // again, and its new messages must not look like old ones.
      dedupe_key: `node:${devEui}:${boot}:${seq}:${at}`,
      raw_payload: data,
      review: null,
      reviewed_at: null,
      review_note: null,
    },
  };
}

export function createNodeUplinkHandler(deps: NodeUplinkDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return json({ error: "method" }, 405);
    const devEui = (request.headers.get("x-node-id") ?? "").toLowerCase();
    const key = request.headers.get("x-node-key") ?? "";
    if (!/^[0-9a-f]{16}$/.test(devEui) || !/^[0-9a-f]{64}$/.test(key))
      return json({ error: "unauthorized" }, 401);

    try {
      // Unknown, revoked and wrong keys get the same answer.
      const stored = await deps.findKeyHash(devEui);
      const matches = sameText(await sha256Hex(key), stored ?? "0".repeat(64));
      if (!stored || !matches) return json({ error: "unauthorized" }, 401);

      // Refused before reading it; the real size is checked again below.
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
        return json({ error: "too_large" }, 413);
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ error: "too_large" }, 413);
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return json({ error: "invalid_json" }, 400);
      }
      const messages = isRecord(body) ? body.messages : undefined;
      if (
        !Array.isArray(messages) ||
        messages.length < 1 ||
        messages.length > MAX_MESSAGES
      )
        return json({ error: "invalid_shape" }, 400);
      if (!(await deps.takeBudget(devEui, messages.length)))
        return json({ error: "rate_limited" }, 429);

      const node = await deps.findNode(devEui);
      if (!node) return json({ status: "unknown_device" });
      if (!(await deps.hiveIsLive(node.hive_id)))
        return json({ status: "ignored", reason: "hive_removed" });

      const now = (deps.now ?? (() => new Date()))().getTime();
      const newId = deps.newId ?? (() => crypto.randomUUID());
      // One bad message is answered on its own: it must not block the queue.
      const parsed = messages.map((item) =>
        toRow(item, devEui, node, now, newId),
      );
      const rows = parsed.flatMap((p) => (p.row ? [p.row] : []));
      const fresh = new Set(rows.length ? await deps.insertVerdicts(rows) : []);
      const results = parsed.map(({ result, row }) =>
        // `delete` so that a message repeated inside one batch is stored once.
        row && fresh.delete(row.dedupe_key)
          ? { ...result, status: "stored" as const }
          : result,
      );
      return json({ status: "ok", results });
    } catch {
      // Storage problem: the node keeps the batch and retries.
      return json({ error: "storage" }, 500);
    }
  };
}
