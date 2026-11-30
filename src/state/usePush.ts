import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { router, usePathname } from "expo-router";
import { supabase } from "../services/supabase";
import {
  PUSH_ENABLED,
  createRegistrar,
  foregroundBehaviour,
  registerForPush,
  routeForNotification,
} from "../services/Push";
import { rememberPushToken } from "../services/pushToken";
import { useApp } from "./AppProvider";

async function claim(token: string, platform: string) {
  const { error } = await supabase!.rpc("claim_push_token", {
    p_token: token,
    p_platform: platform,
  });
  if (error) throw error;
}

/**
 * Registers the phone for node alerts once a real account is open, and opens the
 * right screen when a notification is tapped. Inert unless push is configured.
 */
export function usePushRegistration() {
  const { workspace, syncState } = useApp();
  const path = usePathname();
  const current = useRef(path);
  current.current = path;
  const real = Boolean(workspace && !workspace.demo);
  const registrar = useRef(createRegistrar()).current;

  useEffect(() => {
    if (!PUSH_ENABLED || !real || !supabase) return;
    let cancelled = false;
    const subscriptions: { remove(): void }[] = [];
    void (async () => {
      try {
        const Notifications = await import("expo-notifications");
        // Without a handler an alert that arrives with the app open is dropped.
        Notifications.setNotificationHandler({
          handleNotification: async (n) =>
            foregroundBehaviour(n.request.content.data),
        });
        const open = (response: import("expo-notifications").NotificationResponse) => {
          // Handled once: otherwise the same tap comes back with the next session.
          Notifications.clearLastNotificationResponse();
          const target = routeForNotification(
            response.notification.request.content.data,
          );
          // A second copy of the screen would make back seem to do nothing.
          if (target !== current.current) router.push(target as never);
        };
        if (cancelled) return;
        subscriptions.push(
          Notifications.addPushTokenListener((t) => {
            const next = String(t.data);
            rememberPushToken(next);
            void claim(next, Platform.OS).catch(() => {});
          }),
          Notifications.addNotificationResponseReceivedListener((response) => {
            open(response);
          }),
        );
        // A tap that launched the app arrived before the listener existed.
        const launch = await Notifications.getLastNotificationResponseAsync();
        if (launch && !cancelled) open(launch);
      } catch {
        // Push is a convenience; the in-app alerts keep working.
      }
    })();
    return () => {
      cancelled = true;
      subscriptions.forEach((s) => s.remove());
      registrar.reset();
    };
  }, [real, registrar]);

  // Tried when the account opens and again after each sync, until it works.
  useEffect(() => {
    if (!PUSH_ENABLED || !real || !supabase) return;
    void registrar.run(async () => {
      const Notifications = await import("expo-notifications");
      // Android 13 asks for permission only once a channel exists.
      await Notifications.setNotificationChannelAsync("alerts", {
        name: "Alertas del nodo",
        importance: Notifications.AndroidImportance.HIGH,
      });
      const result = await registerForPush({
        enabled: PUSH_ENABLED,
        platform: Platform.OS,
        allowed: async () => {
          const permissions = await Notifications.getPermissionsAsync();
          if (permissions.granted) return true;
          return (await Notifications.requestPermissionsAsync()).granted;
        },
        token: async () => {
          const token =
            ((await Notifications.getDevicePushTokenAsync()).data as string) ??
            null;
          // Kept even if the claim fails: sign-out must be able to release a
          // token that an earlier launch left on the server.
          if (token) rememberPushToken(token);
          return token;
        },
        claim,
      });
      return result.outcome;
    });
  }, [real, registrar, syncState.lastSyncedAt]);
}
