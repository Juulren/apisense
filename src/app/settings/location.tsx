import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { AppScreen, Empty } from "../../components/AppScreen";
import { Button, Field, Label } from "../../components/ui";
import { TileMap } from "../../components/TileMap";
import { setApiaryLocation } from "../../services/Apiaries";
import {
  COORDINATES_EXAMPLE,
  COORDINATES_PROBLEM,
  coordinatesText,
  parseCoordinates,
} from "../../services/Coordinates";
import { clampZoom, type Point } from "../../services/MapTiles";
import { mapsLink } from "../../services/mapsLink";
import {
  MIN_PLACE_QUERY,
  PLACE_DEBOUNCE_MS,
  searchPlaces,
  type Place,
} from "../../services/Weather";
import { useApp } from "../../state/AppProvider";
import { useTask } from "../../state/useTask";
import { useDoneSound } from "../../state/useDoneSound";
import type { Apiary } from "../../db/types";

/** Where the map opens for an apiary with no place yet: the middle of Mexico. */
const NO_PLACE: Point = { latitude: 23.6, longitude: -102.5 };

/** "Ubicación del apiario": search a place, drag the map, or paste the coordinates. */
export default function ApiaryLocationRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data } = useApp();
  const apiary = data.apiaries.find((a) => a.id === id) ?? data.apiaries[0];
  return apiary ? (
    // Keyed by apiary: a half-chosen place never carries to another.
    <LocationForm key={apiary.id} apiary={apiary} />
  ) : (
    <AppScreen title="Ubicación del apiario" back>
      <Empty>Primero crea un apiario.</Empty>
    </AppScreen>
  );
}

function LocationForm({ apiary }: { apiary: Apiary }) {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const saved =
    apiary.latitude !== null && apiary.longitude !== null
      ? { latitude: apiary.latitude, longitude: apiary.longitude }
      : null;
  const [text, setText] = useState(
      saved ? coordinatesText(saved.latitude, saved.longitude) : "",
    ),
    [center, setCenter] = useState<Point>(saved ?? NO_PLACE),
    [zoom, setZoom] = useState(saved ? 14 : 4),
    [dragging, setDragging] = useState(false),
    [query, setQuery] = useState(""),
    [places, setPlaces] = useState<Place[] | null>(null);
  const offline = app.data.settings.offline === "1";
  useEffect(() => {
    setPlaces(null);
    if (offline || query.trim().length < MIN_PLACE_QUERY) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void searchPlaces(query).then((found) => {
        if (!cancelled) setPlaces(found);
      });
    }, PLACE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, offline]);
  const choose = (point: Point) => {
    setCenter(point);
    setText(coordinatesText(point.latitude, point.longitude));
  };
  const point = parseCoordinates(text);
  const write = (next: string) => {
    setText(next);
    const found = parseCoordinates(next);
    if (!found) return;
    setCenter(found);
    // Pasted over the whole country: come close enough to see the spot.
    setZoom((z) => Math.max(z, 14));
  };
  const save = () =>
    task.run(async () => {
      if (!app.workspace) return;
      if (!point) throw new Error(COORDINATES_PROBLEM);
      await setApiaryLocation(app.workspace.repo, apiary.id, point.latitude, point.longitude);
      await app.refresh();
      done();
      if (router.canGoBack()) router.back();
      else router.replace("/settings/apiary");
    });
  return (
    <AppScreen
      title="Ubicación del apiario"
      subtitle={app.data.apiaries.length > 1 ? apiary.name : undefined}
      back
      pullEnabled={false}
      scrollEnabled={!dragging}
    >
      <View style={{ gap: 8 }}>
        <Field
          testID="place-search"
          label="Buscar un pueblo o una zona"
          value={query}
          onChangeText={setQuery}
          placeholder="Mérida, Yucatán"
          editable={!offline}
          autoCapitalize="words"
        />
        {offline ? (
          <Label muted size={12}>
            La búsqueda y el mapa necesitan conexión: apaga «Sin conexión» en
            Ajustes. Puedes pegar las coordenadas.
          </Label>
        ) : places && places.length === 0 ? (
          <Label muted size={12}>
            No encontré ese lugar. Prueba con el municipio y el estado.
          </Label>
        ) : null}
        {(places ?? []).map((place) => (
          <Button
            key={`${place.latitude},${place.longitude}`}
            label={`${place.name} · ${place.region}`}
            variant="secondary"
            onPress={() => {
              choose(place);
              setZoom(13);
              setQuery("");
              setPlaces(null);
            }}
          />
        ))}
      </View>
      {offline ? null : (
        <View style={{ gap: 6 }}>
          <TileMap
            center={center}
            zoom={zoom}
            onMove={choose}
            onZoom={(z) => setZoom(clampZoom(z))}
            onDragging={setDragging}
          />
          <Label muted size={12}>
            Arrastra el mapa hasta dejar el apiario bajo el marcador.
          </Label>
        </View>
      )}
      <View style={{ gap: 6 }}>
        <Field
          testID="location-coordinates"
          label="Coordenadas"
          value={text}
          onChangeText={write}
          placeholder={COORDINATES_EXAMPLE}
          autoCapitalize="none"
          selectTextOnFocus
        />
        <Label muted size={12} accessibilityLiveRegion="polite">
          {text.trim() && !point
            ? COORDINATES_PROBLEM
            : "En Google Maps, mantén presionado el lugar, toca las coordenadas para copiarlas y pégalas aquí."}
        </Label>
      </View>
      <Button
        testID="location-save"
        label="Usar esta ubicación"
        icon="check"
        disabled={!point}
        loading={task.busy}
        onPress={save}
      />
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
      {point && !app.workspace?.demo ? (
        <Button
          label="Ver en Google Maps"
          icon="map"
          variant="ghost"
          onPress={() =>
            Linking.openURL(mapsLink(point.latitude, point.longitude)).catch(() => {})
          }
        />
      ) : null}
      <Label muted size={12}>
        La búsqueda envía a Open-Meteo solo lo que escribes; el mapa pide a
        OpenStreetMap la zona que miras. Al guardar se activa el clima, que envía
        a Open-Meteo la ubicación redondeada (~1 km). «Ver en Google Maps» envía
        el punto a Google.
      </Label>
    </AppScreen>
  );
}
