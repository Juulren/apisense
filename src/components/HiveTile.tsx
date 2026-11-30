import { Pressable, View } from "react-native";
import { router } from "expo-router";
import { Card, Icon, Label, Row } from "./ui";
import { useTheme } from "./ui/theme";
import { hiveSigns, TINT, useHiveLook } from "./hiveLook";
import { HiveIcon } from "./HiveIcon";
import type { HiveReview } from "../services/HiveStatus";
import type { Hive } from "../db/types";

/** One hive in the grid: its icon, its name and, in one word, where it stands. */
export function HiveTile({ hive, review }: { hive: Hive; review: HiveReview }) {
  const { colors } = useTheme();
  const look = useHiveLook();
  const { outline, ink } = look[review.state];
  const dashed = review.state === "unreviewed" || review.state === "stale";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Abrir ${hive.code}`}
      accessibilityHint={[review.label, review.line].filter(Boolean).join(", ")}
      testID={`hive-row-${hive.code}`}
      onPress={() => router.push({ pathname: "/hive/[id]", params: { id: hive.id } })}
      style={{ flex: 1 }}
    >
      <Card
        style={{
          flex: 1,
          minHeight: 148,
          padding: 12,
          gap: 6,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 2,
          borderColor: outline,
          borderStyle: dashed ? "dashed" : "solid",
        }}
      >
        <HiveIcon size={48} color={colors.amberText} />
        <Label bold size={17} style={{ alignSelf: "stretch", textAlign: "center" }}>
          {hive.code}
        </Label>
        <View
          style={{
            borderRadius: 13,
            paddingHorizontal: 10,
            paddingVertical: 3,
            backgroundColor: ink + TINT,
            maxWidth: "100%",
          }}
        >
          <Row style={{ gap: 5, justifyContent: "center" }}>
            <Icon name={hiveSigns[review.state]} size={15} color={ink} />
            <Label bold size={13} color={ink} style={{ flexShrink: 1 }}>
              {review.label}
            </Label>
          </Row>
        </View>
        {review.line ? (
          <Label muted size={12} style={{ alignSelf: "stretch", textAlign: "center" }}>
            {review.line}
          </Label>
        ) : null}
      </Card>
    </Pressable>
  );
}
