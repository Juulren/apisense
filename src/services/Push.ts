// Push notifications for node alerts. Everything here is optional: without
// Firebase configured (EXPO_PUBLIC_PUSH_ENABLED unset) the app behaves exactly
// as before and alerts stay inside the app.
export const PUSH_ENABLED = process.env.EXPO_PUBLIC_PUSH_ENABLED === "1";

export type PushOutcome = "disabled" | "denied" | "registered" | "failed";
export interface PushDeps {
  enabled: boolean;
  platform: string;
  /** Asks the user for permission when needed; true if notifications are allowed. */
  allowed(): Promise<boolean>;
  /** The device's FCM token. */
  token(): Promise<string | null>;
  /** Stores the token for the signed-in account (RPC claim_push_token). */
  claim(token: string, platform: string): Promise<void>;
}

/** Registers this phone for push. Never throws: a failure just means no push. */
export async function registerForPush(
  deps: PushDeps,
): Promise<{ outcome: PushOutcome; token?: string }> {
  if (!deps.enabled || deps.platform !== "android") return { outcome: "disabled" };
  try {
    if (!(await deps.allowed())) return { outcome: "denied" };
    const token = await deps.token();
    if (!token) return { outcome: "failed" };
    await deps.claim(token, deps.platform);
    return { outcome: "registered", token };
  } catch {
    return { outcome: "failed" };
  }
}

/**
 * Retries a registration that failed (the app can open without signal): call
 * run() again later. It stops once the phone is registered or the person said no,
 * and never runs two attempts at once. reset() starts over for another session.
 */
export function createRegistrar() {
  let session = 0;
  let settled = false;
  let running = false;
  return {
    async run(attempt: () => Promise<PushOutcome>) {
      if (settled || running) return;
      const mine = session;
      running = true;
      try {
        const outcome = await attempt();
        if (mine === session) settled = outcome !== "failed";
      } catch {
        // Tried again on the next call.
      } finally {
        if (mine === session) running = false;
      }
    },
    reset() {
      session++;
      settled = false;
      running = false;
    },
  };
}

/**
 * How a notification shows while the app is open: without this the library drops
 * it. The library keeps one handler for everything, so there is only this one.
 */
export function foregroundBehaviour(data: Record<string, unknown> | undefined) {
  return {
    shouldShowBanner: true,
    shouldShowList: true,
    // A node alert sounds; the reminder the phone schedules itself stays quiet.
    shouldPlaySound: data?.kind !== "reminder",
    shouldSetBadge: false,
  };
}

/** Where tapping a notification should go. Unknown kinds fall back to the alerts list. */
export function routeForNotification(data: Record<string, unknown> | undefined) {
  const kind = data?.kind;
  if (kind === "reminder") return "/hive";
  const hive = typeof data?.hive_id === "string" ? data.hive_id : null;
  if (kind === "node_silent" && hive) return `/hive/${hive}`;
  return "/alerts";
}
