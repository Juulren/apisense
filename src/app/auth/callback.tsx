import { useEffect, useState } from "react";
import { useLinkingURL } from "expo-linking";
import { Redirect } from "expo-router";
import { ActivityIndicator } from "react-native";
import { Screen } from "../../components/ui/Screen";
import { Button, Label } from "../../components/ui";
import { completeAuthCallback } from "../../services/supabase";
import { useApp } from "../../state/AppProvider";
import { DEMO_ONLY } from "../../config/runtime";
import { StartAt } from "../../components/StartAt";
import { startAt } from "../../state/startAt";

/** Longer than this and the screen offers a way out instead of spinning. */
const TOO_LONG_MS = 20_000;

export default function AuthCallback() {
  // Not useURL: with the app already open, Android hands the link over before
  // this screen exists, and useURL then only knows how the app was started
  // (without a link), so it waited for ever. This one keeps the latest link.
  const url = useLinkingURL();
  const app = useApp();
  const [message, setMessage] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), TOO_LONG_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!url || DEMO_ONLY) return;
    let mounted = true;
    void Promise.resolve()
      .then(() => completeAuthCallback(url))
      .then(() => {
        if (mounted) setConfirmed(true);
      })
      .catch((error: unknown) => {
        if (mounted)
          setMessage(
            error instanceof Error
              ? error.message
              : "No se pudo confirmar la sesión.",
          );
      });
    return () => {
      mounted = false;
    };
  }, [url]);
  if (DEMO_ONLY) return <Redirect href="/" />;
  if (confirmed && app.workspace && !app.busy)
    return <StartAt href="/dashboard" />;
  const error =
    message ??
    (confirmed
      ? (app.error ??
        (!app.busy && !app.workspace
          ? "No hay una sesión activa. Vuelve a iniciar sesión con tu cuenta confirmada."
          : null))
      : null);
  return (
    <Screen header={false}>
      <Label bold size={24}>
        Confirmación de tu cuenta
      </Label>
      {error ? (
        <>
          <Label>{error}</Label>
          <Button
            label="Volver a iniciar sesión"
            onPress={() => startAt("/login")}
          />
        </>
      ) : (
        <>
          <ActivityIndicator accessibilityLabel="Confirmando sesión" />
          <Label>
            {confirmed
              ? "Abriendo tu base cifrada…"
              : "Comprobando el enlace de confirmación…"}
          </Label>
          {slow && !confirmed ? (
            <>
              <Label accessibilityLiveRegion="polite">
                Está tardando más de lo normal. Tu correo puede estar ya
                confirmado: prueba a iniciar sesión.
              </Label>
              <Button
                label="Ir a iniciar sesión"
                variant="secondary"
                onPress={() => startAt("/login")}
              />
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
