// iPhone's two bars: the tab bar and the navigation bar (large title on the three
// main screens, centred title with "‹ Atrás" on the rest).
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Badge, Label } from ".";
import { useTheme } from "./theme";
import { HiveIcon } from "../HiveIcon";

export interface Tab {
  label: string;
  selected: boolean;
  onPress: () => void;
}

const TAB_ICONS: Record<string, [on: "home" | "settings", off: "home-outline" | "settings-outline"]> = {
  Inicio: ["home", "home-outline"],
  Ajustes: ["settings", "settings-outline"],
};

export function IosTabBar({ tabs, bottom }: { tabs: Tab[]; bottom: number }) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        backgroundColor: colors.card,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        paddingBottom: bottom,
      }}
    >
      {tabs.map((tab) => {
        const tint = tab.selected ? colors.amberText : colors.muted;
        const icons = TAB_ICONS[tab.label];
        return (
          <Pressable
            key={tab.label}
            testID={`nav-${tab.label}`}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: tab.selected }}
            onPress={tab.onPress}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 49,
              paddingTop: 6,
              alignItems: "center",
              gap: 2,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            {icons ? (
              <Ionicons name={icons[tab.selected ? 0 : 1]} size={25} color={tint} accessible={false} />
            ) : (
              <HiveIcon size={25} color={tint} />
            )}
            <Label size={10} bold={tab.selected} color={tint} maxFontSizeMultiplier={1.3}>
              {tab.label}
            </Label>
          </Pressable>
        );
      })}
    </View>
  );
}

/** What each side of the centred title takes: the badge and the menu fit in it. */
const SIDE = 112;

export function IosHeader({
  title,
  onBack,
  status,
  action,
  wrap,
}: {
  title?: string;
  /** Present on screens that were opened from another one. */
  onBack?: () => void;
  status?: string;
  action?: ReactNode;
  /** With large text the pieces may go to a second line. */
  wrap: boolean;
}) {
  const { colors } = useTheme();
  // It only informs: a touch by accident must not leave the screen.
  const badge = status ? (
    <View accessible accessibilityLabel={status}>
      <Badge label={status} tone={status === "Demo" ? "blue" : "amber"} />
    </View>
  ) : null;
  if (!onBack)
    return (
      <View
        style={{
          width: "100%",
          maxWidth: 480,
          alignSelf: "center",
          flexDirection: "row",
          flexWrap: wrap ? "wrap" : "nowrap",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 4,
          minHeight: 52,
        }}
      >
        <Label bold size={32} accessibilityRole="header" style={{ flex: 1 }}>
          {title ?? ""}
        </Label>
        {badge}
        {action}
      </View>
    );
  return (
    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
      <View
        style={{
          width: "100%",
          maxWidth: 480,
          alignSelf: "center",
          flexDirection: "row",
          flexWrap: wrap ? "wrap" : "nowrap",
          alignItems: "center",
          paddingHorizontal: 6,
          minHeight: 48,
        }}
      >
        <Pressable
          accessibilityRole="button"
          // The same name as on Android: the screen readers and the tests use it.
          accessibilityLabel="Volver"
          onPress={onBack}
          style={({ pressed }) => ({
            width: wrap ? undefined : SIDE,
            minHeight: 48,
            flexDirection: "row",
            alignItems: "center",
            opacity: pressed ? 0.5 : 1,
          })}
        >
          <Ionicons name="chevron-back" size={26} color={colors.amberText} accessible={false} />
          <Label size={17} color={colors.amberText} maxFontSizeMultiplier={1.3}>
            Atrás
          </Label>
        </Pressable>
        <Label
          bold
          size={17}
          numberOfLines={wrap ? undefined : 1}
          accessibilityRole="header"
          style={{ flex: 1, textAlign: "center" }}
        >
          {title ?? ""}
        </Label>
        {/* As wide as the back side, so the title stays in the middle. */}
        <View
          style={{
            minWidth: SIDE,
            flexDirection: "row",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: 4,
          }}
        >
          {badge}
          {action}
        </View>
      </View>
    </View>
  );
}
