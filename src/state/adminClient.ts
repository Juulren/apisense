import { serverUrl, supabase } from "../services/supabase";
import type { AdminClient } from "../services/Admin";

/** The server's administration functions; null in a build without a server. */
export const adminClient = () => supabase as unknown as AdminClient | null;
export const adminServerUrl = () => serverUrl;
