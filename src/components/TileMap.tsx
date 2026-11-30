import { useRef, useState } from "react";
import { Image, Linking, PanResponder, Pressable, View } from "react-native";
import { Icon, IconButton, Label } from "./ui";
import { tokens, useTheme } from "./ui/theme";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  TILE_HEADERS,
  TILE_SIZE,
  pan,
  visibleTiles,
  type Point,
} from "../services/MapTiles";

const HEIGHT = 280;
const PIN = 40;

/**
 * A map to drag under a fixed pin: where the pin points is the chosen place.
 * Zoom is with the buttons.
 */
export function TileMap({
  center,
  zoom,
  onMove,
  onZoom,
  onDragging,
}: {
  center: Point;
  zoom: number;
  /** The finger let go over a new place. */
  onMove: (center: Point) => void;
  onZoom: (zoom: number) => void;
  /** So the screen can hold still while the map is being dragged. */
  onDragging?: (dragging: boolean) => void;
}) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  // The responder is made once; this is how it sees what is current.
  const live = useRef({ center, zoom, onMove, onDragging });
  live.current = { center, zoom, onMove, onDragging };
  const release = (dx: number, dy: number) => {
    const now = live.current;
    setDrag(null);
    now.onDragging?.(false);
    // A tap, or a finger that only shook, does not move the apiary.
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2)
      now.onMove(pan(now.center, now.zoom, dx, dy));
  };
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // The page behind must not take the gesture over to scroll.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => live.current.onDragging?.(true),
      onPanResponderMove: (_e, g) => setDrag({ dx: g.dx, dy: g.dy }),
      onPanResponderRelease: (_e, g) => release(g.dx, g.dy),
      onPanResponderTerminate: (_e, g) => release(g.dx, g.dy),
    }),
  ).current;
  const shown = drag ? pan(center, zoom, drag.dx, drag.dy) : center;
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{
        height: HEIGHT,
        borderRadius: 16,
        overflow: "hidden",
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.card,
      }}
    >
      <View
        testID="tile-map"
        accessible
        accessibilityLabel="Mapa. Arrástralo para poner el apiario bajo el marcador; también puedes escribir las coordenadas."
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        {...responder.panHandlers}
      >
        {visibleTiles(shown, zoom, width, HEIGHT).map((tile) => (
          <Image
            key={tile.key}
            // As a list on purpose: React Native on Android sends the headers
            // only then, and OpenStreetMap blocks a request that does not name
            // the app. "force-cache" keeps tiles instead of asking again.
            source={[
              {
                uri: tile.url,
                headers: TILE_HEADERS,
                cache: "force-cache",
                width: TILE_SIZE,
                height: TILE_SIZE,
              },
            ]}
            fadeDuration={0}
            style={{
              position: "absolute",
              left: tile.left,
              top: tile.top,
              width: TILE_SIZE,
              height: TILE_SIZE,
            }}
          />
        ))}
      </View>
      {/* The pin's tip sits on the centre; touches go through to the map. */}
      <View
        pointerEvents="none"
        style={{ position: "absolute", left: width / 2 - PIN / 2, top: HEIGHT / 2 - PIN + 4 }}
      >
        <Icon name="place" size={PIN} color={tokens.danger} />
      </View>
      <View style={{ position: "absolute", right: 8, top: 8, gap: 8 }}>
        {(
          [
            ["add", "Acercar el mapa", zoom + 1, zoom >= MAX_ZOOM],
            ["remove", "Alejar el mapa", zoom - 1, zoom <= MIN_ZOOM],
          ] as const
        ).map(([icon, label, next, off]) => (
          <View
            key={icon}
            style={{
              backgroundColor: colors.card,
              borderRadius: 24,
              borderWidth: 1,
              borderColor: colors.border,
              opacity: off ? 0.45 : 1,
            }}
          >
            <IconButton icon={icon} label={label} onPress={() => (off ? undefined : onZoom(next))} />
          </View>
        ))}
      </View>
      {/* The credit the map's licence asks for. */}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Mapa de los colaboradores de OpenStreetMap"
        onPress={() =>
          Linking.openURL("https://www.openstreetmap.org/copyright").catch(() => {})
        }
        hitSlop={12}
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          paddingHorizontal: 8,
          paddingVertical: 4,
          backgroundColor: colors.card,
          borderTopRightRadius: 8,
        }}
      >
        <Label size={11}>© colaboradores de OpenStreetMap</Label>
      </Pressable>
    </View>
  );
}
