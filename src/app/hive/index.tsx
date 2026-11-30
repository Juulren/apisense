import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { AppScreen, Empty } from "../../components/AppScreen";
import {
  Button,
  Card,
  Field,
  Label,
  Row,
  Segmented,
} from "../../components/ui";
import { HiveTile } from "../../components/HiveTile";
import { compareCodes, hiveSummaryText } from "../../services/HiveStatus";
import { useHiveReview } from "../../state/useHiveReview";
import { SeasonBrief } from "../../components/SeasonBrief";
import { OverflowMenu } from "../../components/ui/OverflowMenu";
import { NewApiaryForm } from "../../components/NewApiaryForm";
import { addHive } from "../../services/Hives";
import { useApp } from "../../state/AppProvider";
import { useTask } from "../../state/useTask";
import { useDoneSound } from "../../state/useDoneSound";

// "Colmenas": every hive one tap away, as a grid of tiles.
export default function Hives() {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const { data } = app;
  const reviewOf = useHiveReview();
  const { width, fontScale } = useWindowDimensions();
  // One tile per row when two would cut the words.
  const columns = fontScale > 1.3 || width < 340 ? 1 : 2;
  const [query, setQuery] = useState(""),
    [code, setCode] = useState(""),
    [adding, setAdding] = useState(false),
    [newApiary, setNewApiary] = useState(false),
    [selected, setSelected] = useState("");
  const apiary =
    data.apiaries.find((a) => a.id === selected) ?? data.apiaries[0];
  const ofApiary = data.hives.filter(
    (h) => !apiary || h.apiary_id === apiary.id,
  );
  const hives = ofApiary
    .filter((h) => h.code.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => compareCodes(a.code, b.code));
  const tiles = hives.map((hive) => ({ hive, review: reviewOf(hive) }));
  const rows = Array.from({ length: Math.ceil(tiles.length / columns) }, (_, i) =>
    tiles.slice(i * columns, (i + 1) * columns),
  );
  const createHive = () =>
    task.run(async () => {
      if (!app.workspace || !apiary) throw new Error("Primero crea un apiario");
      await addHive(app.workspace.repo, apiary.id, code);
      setCode("");
      setAdding(false);
      await app.refresh();
      done();
    }, "Colmena guardada localmente");
  const showNewApiary = newApiary || !data.apiaries.length;
  return (
    <AppScreen
      title="Colmenas"
      action={
        data.apiaries.length ? (
          <OverflowMenu
            testID="fold-new-apiary"
            label="Opciones de Colmenas"
            items={[
              {
                label: newApiary ? "Cancelar nuevo apiario" : "Nuevo apiario",
                icon: newApiary ? "close" : "add",
                testID: "menu-new-apiary",
                onPress: () => setNewApiary(!newApiary),
              },
            ]}
          />
        ) : undefined
      }
    >
      {showNewApiary ? (
        <NewApiaryForm
          onCreated={(id) => {
            setSelected(id);
            setNewApiary(false);
          }}
        />
      ) : null}
      <SeasonBrief apiary={apiary} />
      {data.apiaries.length > 1 ? (
        <Segmented
          value={apiary?.id ?? ""}
          onChange={setSelected}
          options={data.apiaries.map((a) => ({ value: a.id, label: a.name }))}
        />
      ) : null}
      {ofApiary.length ? (
        <Field
          label="Buscar colmena"
          placeholder="Nombre o código"
          value={query}
          onChangeText={setQuery}
        />
      ) : null}
      {tiles.length ? (
        <Label muted size={13}>
          {hiveSummaryText(tiles.map((t) => t.review.state))}
        </Label>
      ) : null}
      {rows.map((row) => (
        <Row key={row[0]!.hive.id} style={{ alignItems: "stretch", gap: 12 }}>
          {row.map(({ hive, review }) => (
            <HiveTile key={hive.id} hive={hive} review={review} />
          ))}
          {/* Keeps a lone last tile at half the width. */}
          {row.length < columns ? <View style={{ flex: 1 }} /> : null}
        </Row>
      ))}
      {apiary && !hives.length ? (
        <Empty>
          {ofApiary.length
            ? "No hay colmenas para esta búsqueda."
            : "Aún no tienes colmenas."}
        </Empty>
      ) : null}
      {apiary ? (
        <>
          <Button
            label={adding ? "Cancelar" : "Añadir colmena"}
            icon={adding ? "close" : "add"}
            variant="secondary"
            onPress={() => setAdding(!adding)}
          />
          {adding ? (
            <Card>
              <Field
                label="Código de colmena"
                value={code}
                onChangeText={setCode}
                placeholder="Colmena 09"
              />
              <Button
                label="Guardar colmena"
                loading={task.busy}
                onPress={createHive}
              />
            </Card>
          ) : null}
        </>
      ) : null}
      {task.message ? <Label>{task.message}</Label> : null}
    </AppScreen>
  );
}
