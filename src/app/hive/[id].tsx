import { router, useLocalSearchParams } from "expo-router";
import { Alert } from "react-native";
import { useState } from "react";
import { AppScreen, Empty } from "../../components/AppScreen";
import {
  Button,
  Card,
  Icon,
  Label,
  Row,
} from "../../components/ui";
import { useTheme } from "../../components/ui/theme";
import { NodeCard } from "../../components/NodeCard";
import { OverflowMenu } from "../../components/ui/OverflowMenu";
import { VerdictTimeline } from "../../components/VerdictTimeline";
import { checkinSummary } from "../../services/Checkin";
import { removeHive } from "../../services/Hives";
import { hiveStatusSettings } from "../../services/HiveMarks";
import { HiveStatusPicker } from "../../components/HiveStatusPicker";
import { pendingAlerts } from "../../services/EdgeVerdicts";
import { calendarFor, phaseOn, seasonSignals } from "../../services/Seasons";
import { useApp } from "../../state/AppProvider";
import { useNodeState } from "../../state/useNodeState";
import { useTask } from "../../state/useTask";
import { dateLabel, parseTags } from "../../state/selectors";
export default function HiveRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Keyed by hive: nothing unfolded on one carries to another.
  return <HiveDetail key={id} id={id} />;
}
function HiveDetail({ id }: { id: string }) {
  const app = useApp(),
    task = useTask();
  const autoStatus = hiveStatusSettings(app.data.settings).auto;
  const { colors } = useTheme();
  const nodes = useNodeState();
  const hive = app.data.hives.find((h) => h.id === id);
  const apiary = app.data.apiaries.find((a) => a.id === hive?.apiary_id);
  const [shown, setShown] = useState(1);
  const confirmRemove = () => {
    if (!hive || !app.workspace) return;
    const repo = app.workspace.repo;
    Alert.alert(
      "¿Quitar la colmena?",
      `¿Seguro que quieres quitar ${hive.code}? Se quitan también sus notas, seguimientos y micrófonos. Dejará de aparecer en la app, el cambio se sincroniza y no se puede deshacer desde aquí.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Sí, quitar",
          style: "destructive",
          onPress: () =>
            task.run(async () => {
              await removeHive(repo, hive.id);
              await app.refresh();
              (router.canGoBack() ? router.back() : router.replace("/hive"));
            }),
        },
      ],
    );
  };
  const inspections = app.data.inspections
    .filter((i) => i.hive_id === id)
    .sort((a, b) => b.inspected_at.localeCompare(a.inspected_at));
  const today = new Date();
  const signals = seasonSignals(
    inspections,
    phaseOn(calendarFor(apiary).calendar, today).info?.phase ?? null,
    today,
  );
  const toReview = pendingAlerts(app.data.verdicts).some(
    (v) => v.hive_id === id,
  );
  const note = (variant: "primary" | "secondary") => (
    <Button
      label="Anotar"
      icon="edit-note"
      variant={variant}
      onPress={() =>
        router.push({ pathname: "/inspection", params: { hiveId: id } })
      }
    />
  );
  return (
    <AppScreen
      title={hive?.code ?? "Detalle de colmena"}
      subtitle={app.data.apiaries.length > 1 ? apiary?.name : undefined}
      back
      action={
        hive ? (
          <OverflowMenu
            testID="fold-admin"
            label="Opciones de la colmena"
            items={[
              {
                label: "Cambiar nombre",
                icon: "edit",
                testID: "menu-rename",
                onPress: () =>
                  router.push({ pathname: "/rename-hive", params: { hiveId: id } }),
              },
              {
                label: "Vincular nodo",
                icon: "link",
                testID: "menu-link-node",
                onPress: () => router.push({ pathname: "/pairing", params: { hiveId: id } }),
              },
              {
                label: "Quitar colmena",
                icon: "delete-outline",
                danger: true,
                testID: "menu-remove",
                onPress: confirmRemove,
              },
            ]}
          />
        ) : undefined
      }
    >
      {!hive ? (
        <Empty>La colmena no existe en esta base local.</Empty>
      ) : (
        <>
          {autoStatus ? null : <HiveStatusPicker hive={hive} />}
          <NodeCard hiveId={id} state={nodes.stateOf(id)} />
          {signals.map((signal) => (
            <Card
              key={signal.text}
              tone={signal.tone === "info" ? "blue" : "amber"}
              style={{ padding: 14 }}
            >
              <Row>
                <Icon
                  name={signal.tone === "info" ? "info-outline" : "report-problem"}
                  color={
                    signal.tone === "info" ? colors.blueText : colors.amberText
                  }
                />
                <Label size={13} style={{ flex: 1 }}>
                  {signal.text}
                </Label>
              </Row>
            </Card>
          ))}
          {toReview ? (
            <Button label="Revisar" onPress={() => router.push("/alerts")} />
          ) : (
            note("primary")
          )}
          <VerdictTimeline hiveId={id} />
          {inspections.slice(0, shown).map((inspection, i) => (
            <Card key={inspection.id} style={{ gap: 6 }}>
              <Label bold>{i === 0 ? "Última nota" : "Nota"}</Label>
              <Label muted size={12}>
                {dateLabel(inspection.inspected_at)}
                {inspection.synced_at ? "" : " · sin enviar"}
              </Label>
              {checkinSummary(inspection).length ? (
                <Label bold size={12}>
                  {checkinSummary(inspection).join(" · ")}
                </Label>
              ) : null}
              {inspection.notes ? <Label>{inspection.notes}</Label> : null}
              {parseTags(inspection.tags_json).length ? (
                <Label muted size={12}>
                  {parseTags(inspection.tags_json).join(" · ")}
                </Label>
              ) : null}
            </Card>
          ))}
          {!inspections.length ? <Label muted>Aún no hay notas.</Label> : null}
          {inspections.length > shown ? (
            <Button
              label="Ver observaciones anteriores"
              variant="ghost"
              onPress={() => setShown(shown + 5)}
            />
          ) : null}
          {toReview ? note("secondary") : null}
          {task.message ? <Label>{task.message}</Label> : null}
        </>
      )}
    </AppScreen>
  );
}
