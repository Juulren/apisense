import { Pressable, View } from "react-native";
import { Icon, Label, Row } from "./ui";
import { tokens, useTheme } from "./ui/theme";
import { monthLong, monthShort } from "../services/Seasons";

/** Twelve months to mark as harvest time. A mark has a tick, not only a colour. */
export function HarvestMonths({
  value,
  onChange,
}: {
  value: number[];
  onChange: (months: number[]) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {monthShort.map((month, i) => {
        const marked = value.includes(i);
        return (
          <Pressable
            key={month}
            testID={`harvest-${i + 1}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: marked }}
            accessibilityLabel={`Cosecha en ${monthLong[i]}`}
            onPress={() => onChange(marked ? value.filter((m) => m !== i) : [...value, i])}
            style={{
              // Four to a row; large text wraps to fewer.
              flexGrow: 1,
              flexBasis: "22%",
              minWidth: 72,
              minHeight: 48,
              borderRadius: 12,
              borderWidth: marked ? 2 : 1,
              borderColor: marked ? tokens.honeyHover : colors.border,
              backgroundColor: marked ? colors.amber : colors.card,
              alignItems: "center",
              justifyContent: "center",
              paddingVertical: 8,
            }}
          >
            <Row style={{ gap: 4, justifyContent: "center" }}>
              {marked ? <Icon name="check" size={16} color={colors.amberText} /> : null}
              <Label bold color={marked ? colors.amberText : colors.text}>
                {month}
              </Label>
            </Row>
          </Pressable>
        );
      })}
    </View>
  );
}
