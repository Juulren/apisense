import { View } from "react-native";
import { router } from "expo-router";
import { Button, Card, Icon, Label, Row } from "./ui";
import { useTask } from "../state/useTask";
import { setApiaryLocation } from "../services/Apiaries";
import { useApp } from "../state/AppProvider";
import { useWeather } from "../state/useWeather";
import { ageLabel } from "../services/Weather";
import type { Apiary } from "../db/types";

/**
 * Current weather for the apiary. The place is chosen and changed in Ajustes;
 * with none yet, a button leads there.
 */
export function WeatherCard({ apiary }: { apiary: Apiary | undefined }) {
  const state = useWeather(apiary);
  const app = useApp();
  const task = useTask();
  if (!apiary || !state) return null;
  if (state.disabled === "off" || state.disabled === "no-location") {
    const hasPlace = apiary.latitude !== null && apiary.longitude !== null;
    return (
      <Card>
        <Row>
          <View style={{ flex: 1, gap: 2 }}>
            <Label bold>Clima del apiario</Label>
            <Label muted size={12}>
              {hasPlace
                ? "El clima está desactivado."
                : "Elige dónde está tu apiario para ver el clima."}
            </Label>
          </View>
          {hasPlace ? (
            <Button
              label="Activar clima"
              variant="secondary"
              compact
              loading={task.busy}
              onPress={() =>
                task.run(async () => {
                  if (!app.workspace || apiary.latitude === null || apiary.longitude === null) return;
                  await setApiaryLocation(app.workspace.repo, apiary.id, apiary.latitude, apiary.longitude);
                  await app.refresh();
                })
              }
            />
          ) : (
            <Button
              label="Elegir lugar"
              variant="secondary"
              compact
              onPress={() =>
                router.push({ pathname: "/settings/location", params: { id: apiary.id } })
              }
            />
          )}
        </Row>
        {task.message ? <Label>{task.message}</Label> : null}
      </Card>
    );
  }
  const reading = state.reading;
  return (
    <Card>
      <Row>
        <View style={{ flex: 1 }}>
          <Label bold>Clima del apiario</Label>
        </View>
        <Icon name="cloud-queue" />
      </Row>
      {reading ? (
        <>
          <Label bold size={20}>
            {Math.round(reading.temperature)} °C · {Math.round(reading.humidity)} %
          </Label>
          <Label>
            Viento {Math.round(reading.wind)} km/h · Lluvia{" "}
            {reading.precipitation.toFixed(1)} mm
          </Label>
          <Label muted size={12}>
            {ageLabel(reading.fetchedAt)}
            {state.stale || state.disabled === "offline"
              ? " · sin actualizar"
              : ""}{" "}
            · Estimado, no medido aquí
          </Label>
        </>
      ) : (
        <Label muted>Sin datos recientes del clima.</Label>
      )}
    </Card>
  );
}
