import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { VerdictInsert } from "../functions/_shared/loraUplinkHandler";
import { createNodeUplinkHandler } from "../functions/_shared/nodeUplinkHandler";

// What the firmware's own C++ code builds (tools/edge-ai/firmware/host_test, with
// the argument `batch`), read by the real function.
const BATCH = readFileSync(new URL("./fixtures/node_batch.json", import.meta.url), "utf8");

describe("the batch the node builds", () => {
  it("is accepted by the function, message by message", async () => {
    const stored: VerdictInsert[] = [];
    const key = "a1".repeat(32);
    const handler = createNodeUplinkHandler({
      findKeyHash: async () => (await import("../functions/_shared/nodeUplinkHandler")).sha256Hex(key),
      takeBudget: async () => true,
      findNode: async () => ({ id: "mic", hive_id: "hive" }),
      hiveIsLive: async () => true,
      insertVerdicts: async (rows) => {
        stored.push(...rows);
        return rows.map((r) => r.dedupe_key);
      },
      now: () => new Date(1_764_201_300_000),
    });
    const response = await handler(
      new Request("https://test/node-uplink", {
        method: "POST",
        headers: { "x-node-id": "246f28fffeaabbcc", "x-node-key": key },
        body: BATCH,
      }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as any).results.map((r: any) => [r.boot, r.seq, r.status])).toEqual([
      [3, 40, "stored"],
      [3, 41, "stored"],
      [4, 0, "stored"],
    ]);
    expect(stored.map((r) => [r.class_code, r.battery_v, r.recorded_at])).toEqual([
      [0, 3.3, new Date(1_764_200_000_000).toISOString()],
      [1, 3.3, new Date(1_764_200_600_000).toISOString()],
      [0, 3.3, new Date(1_764_201_200_000).toISOString()],
    ]);
  });
});
