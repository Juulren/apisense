import { useState } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { AppScreen } from "../../components/AppScreen";
import { Button, Field, Label } from "../../components/ui";
import { MAX_REPORT, MIN_REPORT, sendBugReport } from "../../services/BugReports";
import { supabase } from "../../services/supabase";
import { useApp } from "../../state/AppProvider";
import { useTask } from "../../state/useTask";
import { useDoneSound } from "../../state/useDoneSound";

/** The system's version and, on Android, the phone's model: what helps to find a fault. */
function phone() {
  if (Platform.OS === "ios") return `iOS ${Platform.Version}`;
  if (Platform.OS !== "android") return Platform.OS;
  const { Release, Manufacturer, Model } = Platform.constants;
  return `Android ${Release} · ${Manufacturer} ${Model}`;
}

/** "Reportar una falla": it reaches the superadministrator inside the app. */
export default function ReportProblem() {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const [text, setText] = useState(""),
    [sent, setSent] = useState(false);
  const demo = app.workspace?.demo ?? true;
  const offline = app.data.settings.offline === "1";
  const send = () =>
    task.run(async () => {
      await sendBugReport(supabase, text, Constants.expoConfig?.version ?? "", phone());
      setText("");
      setSent(true);
      done();
    });
  return (
    <AppScreen title="Reportar una falla" back>
      <Field
        testID="report-text"
        label="¿Qué pasó?"
        value={text}
        onChangeText={(value) => {
          setText(value);
          setSent(false);
        }}
        placeholder="Qué estabas haciendo, qué esperabas y qué salió mal"
        multiline
        maxLength={MAX_REPORT}
        style={{ minHeight: 160, textAlignVertical: "top" }}
      />
      <Label muted size={12}>
        {demo
          ? "En la demo no se envía nada."
          : offline
            ? "Para enviarlo apaga «Sin conexión» en Ajustes."
            : `Lo lee solo quien administra la app. Se envían tu texto, tu nombre y correo, la versión de la app y el modelo de tu teléfono. No escribas contraseñas ni claves. Mínimo ${MIN_REPORT} caracteres.`}
      </Label>
      <Button
        testID="report-send"
        label="Enviar reporte"
        icon="send"
        loading={task.busy}
        disabled={demo || offline || text.trim().length < MIN_REPORT}
        onPress={send}
      />
      {sent ? (
        <Label bold accessibilityLiveRegion="polite">
          Reporte enviado. Gracias.
        </Label>
      ) : null}
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
    </AppScreen>
  );
}
