import { useState } from "react";
import { Button, Card, Field, Label } from "./ui";
import { useApp } from "../state/AppProvider";
import { useTask } from "../state/useTask";
import { useDoneSound } from "../state/useDoneSound";
import {
  COORDINATES_EXAMPLE,
  COORDINATES_PROBLEM,
  parseCoordinates,
} from "../services/Coordinates";

/** A new apiary: a name and, optionally, its coordinates. */
export function NewApiaryForm({ onCreated }: { onCreated: (id: string) => void }) {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const [name, setName] = useState(""),
    [coordinates, setCoordinates] = useState("");
  const create = () =>
    task.run(async () => {
      if (!app.workspace) return;
      if (name.trim().length < 3)
        throw new Error("Escribe un nombre de al menos 3 caracteres");
      const place = parseCoordinates(coordinates);
      if (coordinates.trim() && !place) throw new Error(COORDINATES_PROBLEM);
      const created = await app.workspace.repo.save("apiaries", {
        user_id: app.workspace.userId,
        name: name.trim(),
        latitude: place?.latitude ?? null,
        longitude: place?.longitude ?? null,
        check_interval_minutes: 15,
        // The weather is on by default wherever there is a location.
        weather_enabled: place ? 1 : 0,
      });
      setName("");
      setCoordinates("");
      await app.refresh();
      done();
      onCreated(created.id);
    }, "Apiario guardado en este dispositivo");
  return (
    <Card>
      <Label bold>Nuevo apiario</Label>
      <Field
        label="Nombre del apiario"
        value={name}
        onChangeText={setName}
        placeholder="Apiario Flor de Tajonal"
      />
      <Field
        testID="new-apiary-coordinates"
        label="Coordenadas (opcional)"
        value={coordinates}
        onChangeText={setCoordinates}
        placeholder={COORDINATES_EXAMPLE}
        autoCapitalize="none"
      />
      <Button label="Crear apiario" loading={task.busy} onPress={create} />
      {task.message ? <Label>{task.message}</Label> : null}
    </Card>
  );
}
