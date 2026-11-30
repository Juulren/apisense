import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { router, type Href } from "expo-router";
import { Card, Icon, Label, Row, type IconName } from "./ui";
import { useTheme } from "./ui/theme";

/** A card that opens another screen. */
export function LinkRow({
  icon,
  title,
  caption,
  label,
  href,
  testID,
  badge,
}: {
  icon?: IconName;
  title: string;
  caption?: string | null;
  /** What a screen reader says. */
  label: string;
  href: Href;
  testID: string;
  badge?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => router.push(href)}
      style={{ minHeight: 64 }}
    >
      <Card style={{ padding: 16 }}>
        {/* Wraps instead of squeezing the name at large text sizes. */}
        <Row style={{ flexWrap: "wrap", rowGap: 6 }}>
          {icon ? <Icon name={icon} size={22} /> : null}
          <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 120 }}>
            <Label bold size={16}>
              {title}
            </Label>
            {caption ? (
              <Label muted size={12}>
                {caption}
              </Label>
            ) : null}
          </View>
          {badge}
          <Icon name="chevron-right" size={22} color={colors.muted} />
        </Row>
      </Card>
    </Pressable>
  );
}
