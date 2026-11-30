import { useState } from "react";
import { View } from "react-native";
import { Button, Card, Field, Label } from "./ui";
import { useApp } from "../state/AppProvider";
import { useTask } from "../state/useTask";
import { useDoneSound } from "../state/useDoneSound";
import { useAccountEmail } from "../state/useAccountEmail";
import { useAccess } from "../state/useAccess";
import { newPasswordProblem } from "../services/Profile";
import { startAt } from "../state/startAt";

/** "Mi cuenta": the name shown in the greeting, and the account's own controls. */
export function ProfileSection() {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const demo = app.workspace?.demo ?? true;
  const email = useAccountEmail(demo);
  // Offline the role is unknown, but deleting is disabled then anyway.
  const { access, ready } = useAccess();
  const protectedAccount = access.role === "superadmin";
  const [draft, setDraft] = useState<string | null>(null),
    [panel, setPanel] = useState<"none" | "password" | "delete">("none"),
    [current, setCurrent] = useState(""),
    [next, setNext] = useState("");
  const saved = app.data.settings.name ?? "";
  const name = draft ?? saved;
  const close = () => {
    setPanel("none");
    setCurrent("");
    setNext("");
  };
  const offline = app.data.settings.offline === "1";
  return (
    <>
      <Card style={{ padding: 16, gap: 12 }}>
        <Field
          testID="profile-name"
          label="Tu nombre"
          value={name}
          onChangeText={setDraft}
          placeholder="Cómo quieres que te saludemos"
          maxLength={50}
          autoCapitalize="words"
        />
        <Button
          label="Guardar nombre"
          variant="secondary"
          disabled={draft === null || draft.trim() === saved}
          loading={task.busy && panel === "none"}
          onPress={() =>
            task.run(async () => {
              const result = await app.saveName(name);
              setDraft(null);
              done();
              task.setMessage(
                result.synced || demo
                  ? "Nombre guardado"
                  : "Nombre guardado en este dispositivo; se enviará a tu cuenta al volver la conexión",
              );
            })
          }
        />
        {demo ? (
          <Label muted size={12}>
            Demo: el nombre solo se guarda en este teléfono.
          </Label>
        ) : (
          <View style={{ gap: 4 }}>
            <Label muted size={12}>
              Correo
            </Label>
            <Label bold>{email ?? "—"}</Label>
          </View>
        )}
      </Card>
      {demo ? null : panel === "password" ? (
        <Card style={{ padding: 16 }}>
          <Field
            testID="profile-current-password"
            label="Contraseña actual"
            secureTextEntry
            autoComplete="current-password"
            value={current}
            onChangeText={setCurrent}
          />
          <Field
            testID="profile-new-password"
            label="Contraseña nueva"
            secureTextEntry
            autoComplete="new-password"
            placeholder="Mínimo 10 caracteres"
            value={next}
            onChangeText={setNext}
          />
          <Button
            label="Guardar contraseña"
            loading={task.busy}
            onPress={() =>
              task.run(async () => {
                const problem = newPasswordProblem(next, email ?? "");
                if (problem) throw new Error(problem);
                await app.changePassword(current, next);
                close();
                done();
                task.setMessage("Contraseña actualizada");
              })
            }
          />
          <Button label="Cancelar" variant="ghost" onPress={close} />
        </Card>
      ) : (
        <Button
          label="Cambiar contraseña"
          variant="secondary"
          icon="lock"
          disabled={offline || panel === "delete"}
          onPress={() => setPanel("password")}
        />
      )}
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
      {demo ? null : panel === "delete" && !protectedAccount ? (
        <Card style={{ padding: 16 }}>
          <Label bold accessibilityRole="header">
            Borrar mi cuenta
          </Label>
          <Label tone="warning">
            Se borrarán para siempre tu cuenta y todos tus datos en la nube
            (apiarios, colmenas, observaciones, lecturas y avisos), y también los
            de este dispositivo. Lo que aún no se haya sincronizado (
            {app.data.pending} registros) se perderá. No se puede deshacer.
          </Label>
          <Field
            testID="delete-password"
            label="Tu contraseña, para confirmar"
            secureTextEntry
            autoComplete="current-password"
            value={current}
            onChangeText={setCurrent}
          />
          <Button
            label="Borrar cuenta y datos"
            variant="danger"
            icon="delete-forever"
            loading={task.busy}
            disabled={current.length === 0}
            onPress={() =>
              task.run(async () => {
                await app.deleteAccount(current);
                startAt("/");
              })
            }
          />
          <Button label="Cancelar" variant="ghost" onPress={close} />
        </Card>
      ) : (
        // Apart from the everyday buttons above.
        <View style={{ gap: 6, marginTop: 16 }}>
          <Button
            testID="delete-account"
            label="Borrar mi cuenta"
            variant="danger"
            icon="delete-forever"
            disabled={!ready || protectedAccount || offline || panel === "password"}
            onPress={() => setPanel("delete")}
          />
          {protectedAccount ? (
            <Label muted size={12}>
              Esta es la cuenta del superadministrador: no se puede borrar.
            </Label>
          ) : null}
        </View>
      )}
      {!demo && offline ? (
        <Label muted size={12}>
          La contraseña y el borrado necesitan conexión: apaga «Sin conexión» en
          Ajustes.
        </Label>
      ) : null}
    </>
  );
}
