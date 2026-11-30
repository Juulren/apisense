import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { createNodeUplinkHandler } from "../_shared/nodeUplinkHandler.ts";

const required = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};
function serviceKey() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    const configured = JSON.parse(keys);
    if (typeof configured.default === "string") return configured.default;
  }
  return required("SUPABASE_SERVICE_ROLE_KEY");
}
// The service key never leaves this function and is used only to check a node's
// key and budget, look up its hive and insert its verdicts.
const client = createClient(required("SUPABASE_URL"), serviceKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(
  createNodeUplinkHandler({
    async findKeyHash(devEui) {
      const { data, error } = await client
        .from("node_keys")
        .select("key_hash")
        .eq("dev_eui", devEui)
        .is("revoked_at", null)
        .maybeSingle();
      if (error) throw error;
      return data?.key_hash ?? null;
    },
    async takeBudget(devEui, messages) {
      const { data, error } = await client.rpc("node_take_budget", {
        p_dev_eui: devEui,
        p_messages: messages,
      });
      if (error) throw error;
      return data === true;
    },
    async findNode(devEui) {
      const { data, error } = await client
        .from("iot_microphones")
        .select("id,hive_id")
        .eq("dev_eui", devEui)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    async hiveIsLive(hiveId) {
      const { data, error } = await client
        .from("hives")
        .select("id")
        .eq("id", hiveId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
    async insertVerdicts(rows) {
      const { data, error } = await client
        .from("edge_verdicts")
        .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true })
        .select("dedupe_key");
      if (error) throw error;
      return (data ?? []).map((row) => String(row.dedupe_key));
    },
  }),
);
