import { useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { AppScreen, Empty } from "../components/AppScreen";
import { Button, Field, Label } from "../components/ui";
import { renameHive } from "../services/Hives";
import { useApp } from "../state/AppProvider";
import { useTask } from "../state/useTask";
import { useDoneSound } from "../state/useDoneSound";
import type { Hive } from "../db/types";

/** "Cambiar nombre" on its own screen: going back leaves the name as it was. */
export default function RenameHiveRoute() {
  const { hiveId } = useLocalSearchParams<{ hiveId: string }>();
  const hive = useApp().data.hives.find((h) => h.id === hiveId);
  return (
    <AppScreen title="Cambiar nombre" back>
      {hive ? (
        // Keyed by hive: a half-typed name never carries to another.
        <RenameForm key={hive.id} hive={hive} />
      ) : (
        <Empty>La colmena no existe en esta base local.</Empty>
      )}
    </AppScreen>
  );
}

function RenameForm({ hive }: { hive: Hive }) {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const [name, setName] = useState(hive.code);
  const save = () =>
    task.run(async () => {
      if (!app.workspace) return;
      await renameHive(app.workspace.repo, hive.id, name);
      await app.refresh();
      done();
      if (router.canGoBack()) router.back();
      else router.replace("/hive");
    });
  return (
    <>
      <Field
        testID="rename-name"
        label="Nombre o código"
        value={name}
        onChangeText={setName}
        maxLength={40}
        autoFocus
        selectTextOnFocus
      />
      <Button
        testID="rename-save"
        label="Guardar nombre"
        icon="check"
        loading={task.busy}
        disabled={!name.trim() || name.trim() === hive.code}
        onPress={save}
      />
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
      <Label muted size={12}>
        Si regresas con la flecha o con «Atrás», no se cambia nada.
      </Label>
    </>
  );
}
