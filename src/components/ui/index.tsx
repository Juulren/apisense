import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
  type TextInputProps,
} from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import Ionicons from "@expo/vector-icons/Ionicons";
import { tokens, useTheme } from "./theme";
import { font, IOS } from "./platform";
import { iosIcons } from "./iosIcons";

export type IconName = ComponentProps<typeof MaterialIcons>["name"];
export function Icon({
  name,
  color,
  size = 24,
}: {
  name: IconName;
  color?: string;
  size?: number;
}) {
  const { colors } = useTheme();
  const symbol = IOS ? iosIcons[name] : undefined;
  if (symbol)
    return (
      <Ionicons name={symbol} size={size} color={color ?? colors.text} accessible={false} />
    );
  return (
    <MaterialIcons
      name={name}
      size={size}
      color={color ?? colors.text}
      accessible={false}
    />
  );
}
export function Label({
  children,
  muted = false,
  size = 14,
  bold = false,
  color,
  style,
  accessibilityRole,
  accessibilityLiveRegion,
  tone,
  maxFontSizeMultiplier,
  selectable,
  numberOfLines,
}: {
  children: ReactNode;
  numberOfLines?: number;
  /** Text a person may want to copy. */
  selectable?: boolean;
  maxFontSizeMultiplier?: number;
  muted?: boolean;
  size?: number;
  bold?: boolean;
  color?: string;
  style?: ComponentProps<typeof Text>["style"];
  accessibilityRole?: ComponentProps<typeof Text>["accessibilityRole"];
  accessibilityLiveRegion?: ComponentProps<
    typeof Text
  >["accessibilityLiveRegion"];
  tone?: "warning" | "danger";
}) {
  const { colors } = useTheme();
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      accessibilityRole={accessibilityRole}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      accessibilityLiveRegion={
        accessibilityLiveRegion ?? (tone ? "polite" : undefined)
      }
      style={[
        {
          color:
            color ??
            (tone === "warning"
              ? colors.amberText
              : tone === "danger"
                ? colors.dangerText
                : muted
                  ? colors.muted
                  : colors.text),
          ...font(bold),
          fontSize: size,
          lineHeight: size * 1.45,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
export function Card({
  children,
  tone,
  style,
}: {
  children: ReactNode;
  tone?: "amber" | "green" | "blue";
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: tone ? colors[tone] : colors.card,
          borderColor: tone
            ? colors[(tone + "Text") as "amberText"] + "22"
            : colors.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Button({
  label,
  onPress,
  icon,
  variant = "primary",
  disabled,
  loading,
  compact = false,
  testID,
}: {
  label: string;
  onPress: () => void | Promise<void>;
  icon?: IconName;
  /** "danger" is only for what cannot be undone. */
  variant?: "primary" | "secondary" | "audio" | "sync" | "ghost" | "danger";
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const background = {
    primary: tokens.honey,
    secondary: IOS ? colors.soft : colors.card,
    audio: tokens.audio,
    sync: tokens.sync,
    ghost: "transparent",
    danger: tokens.danger,
  }[variant];
  const foreground =
    variant === "primary"
      ? "#141C29"
      : variant === "secondary"
        ? colors.text
        : variant === "ghost"
          ? colors.amberText
          : "#FFFFFF";
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{
        disabled: !!disabled || !!loading,
        busy: !!loading,
      }}
      aria-disabled={!!disabled || !!loading}
      aria-busy={!!loading}
      disabled={disabled || loading}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed, hovered }) => [
        {
          minHeight: variant === "primary" && !compact ? (IOS ? 50 : 52) : 48,
          paddingHorizontal: 18,
          paddingVertical: 12,
          borderRadius: IOS || variant === "secondary" ? 12 : 16,
          backgroundColor: background,
          borderWidth: 1,
          borderColor: focused
            ? tokens.blue
            : variant === "secondary" && !IOS
              ? colors.border
              : "transparent",
          opacity: disabled ? 0.45 : pressed ? 0.7 : hovered ? 0.88 : 1,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : icon ? (
        <Icon name={icon} color={foreground} size={20} />
      ) : null}
      <Label
        bold
        size={IOS ? 16 : 13}
        color={foreground}
        style={{ flexShrink: 1, textAlign: "center" }}
      >
        {label}
      </Label>
    </Pressable>
  );
}
/** A button that is only an icon: 48 dp to touch, always with a spoken label. */
export function IconButton({
  icon,
  label,
  onPress,
  expanded,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** For one that opens and closes something. */
  expanded?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={{
        minWidth: 48,
        minHeight: 48,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={icon} />
    </Pressable>
  );
}
export function Field({
  label,
  error,
  ...props
}: TextInputProps & { label: string; error?: string }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Label bold>{label}</Label>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          {
            minHeight: IOS ? 44 : 52,
            borderRadius: IOS ? 10 : 12,
            borderWidth: focused ? 2 : 1,
            borderColor: error
              ? tokens.danger
              : focused
                ? tokens.honey
                : colors.border,
            backgroundColor: colors.soft,
            color: colors.text,
            ...font(),
            fontSize: IOS ? 17 : 15,
            padding: 14,
          },
          props.style,
        ]}
      />
      {error ? <Label tone="danger">{error}</Label> : null}
    </View>
  );
}
export function Badge({
  label,
  tone = "green",
}: {
  label: string;
  tone?: "green" | "amber" | "blue" | "neutral";
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: tone === "neutral" ? colors.soft : colors[tone],
        borderRadius: 99,
        paddingHorizontal: 10,
        paddingVertical: 4,
      }}
    >
      <Text
        style={{
          ...font(),
          fontSize: 11,
          color: tone === "neutral" ? colors.muted : colors[`${tone}Text`],
        }}
      >
        {label}
      </Text>
    </View>
  );
}
export function Section({
  title,
  caption,
  children,
}: {
  title: string;
  caption?: string;
  children?: ReactNode;
}) {
  return (
    <View style={{ gap: 14 }}>
      <View>
        <Label bold size={18} accessibilityRole="header">
          {title}
        </Label>
        {caption ? (
          <Label muted size={12}>
            {caption}
          </Label>
        ) : null}
      </View>
      {children}
    </View>
  );
}
export function Row({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Toggle({
  label,
  value,
  onChange,
  caption,
  testID,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  caption?: string;
  testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <Row>
      <View style={{ flex: 1 }}>
        <Label bold>{label}</Label>
        {caption ? (
          <Label muted size={12}>
            {caption}
          </Label>
        ) : null}
      </View>
      <Switch
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: tokens.honey }}
        thumbColor="#FFFFFF"
      />
    </Row>
  );
}
/**
 * Choices as chips. With `scroll` they sit in ONE row you can drag sideways (for
 * long lists such as the hives); the chosen one is scrolled into view.
 */
const SEGMENT_TEXT = { alignSelf: "stretch", textAlign: "center" } as const;
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  scroll = false,
}: {
  value: T;
  options: { value: T; label: string; description?: string }[];
  onChange: (v: T) => void;
  scroll?: boolean;
}) {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const largeText = fontScale > 1.2;
  const rows = width < 380 || options.some((option) => option.description);
  const strip = useRef<ScrollView>(null);
  const offsets = useRef<Record<string, { x: number; w: number }>>({});
  const placed = useRef(false);
  useEffect(() => {
    const at = offsets.current[value];
    if (scroll && at) strip.current?.scrollTo({ x: Math.max(0, at.x - 24), animated: true });
  }, [value, scroll]);
  if (IOS && !scroll && !largeText && options.length <= 4 && !options.some((o) => o.description))
    return <SegmentedTrack value={value} options={options} onChange={onChange} />;
  const chips = options.map((option) => (
    <Pressable
      key={option.value}
      accessibilityRole="radio"
      accessibilityLabel={
        option.description ? `${option.label} · ${option.description}` : option.label
      }
      accessibilityState={{ checked: option.value === value }}
      aria-checked={option.value === value}
      onPress={() => onChange(option.value)}
      onLayout={(e) => {
        offsets.current[option.value] = {
          x: e.nativeEvent.layout.x,
          w: e.nativeEvent.layout.width,
        };
        // First layout: bring the chosen chip into view (later changes use the effect above).
        if (scroll && option.value === value && !placed.current) {
          placed.current = true;
          strip.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 24), animated: false });
        }
      }}
      style={{
        ...(scroll
          ? { minWidth: 112 }
          : { flexGrow: 1, flexBasis: largeText ? (rows ? "100%" : "45%") : 100 }),
        borderWidth: option.value === value ? 2 : 1,
        borderColor: option.value === value ? tokens.honey : colors.border,
        borderRadius: 12,
        padding: 12,
        minHeight: 48,
        alignItems: "center",
        justifyContent: "center",
        gap: 3,
        backgroundColor: option.value === value ? colors.amber : colors.card,
      }}
    >
      {/* The whole width of its button: a name that needs two lines was measured as one and cut. */}
      <Label size={12} bold color={option.value === value ? colors.amberText : colors.muted} style={SEGMENT_TEXT}>
        {option.label}
      </Label>
      {option.description ? (
        <Label size={12} color={option.value === value ? colors.amberText : colors.muted} style={SEGMENT_TEXT}>
          {option.description}
        </Label>
      ) : null}
    </Pressable>
  ));
  if (scroll)
    return (
      <ScrollView
        ref={strip}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="radiogroup"
        contentContainerStyle={{ gap: 8, paddingVertical: 2, paddingRight: 8 }}
      >
        {chips}
      </ScrollView>
    );
  return (
    <View
      accessibilityRole="radiogroup"
      style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}
    >
      {chips}
    </View>
  );
}
/** The iOS segmented control. */
function SegmentedTrack<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const { colors, dark } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      style={{
        flexDirection: "row",
        padding: 2,
        borderRadius: 9,
        backgroundColor: dark ? "#7676803D" : "#7676801F",
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(option.value)}
            hitSlop={{ top: 6, bottom: 6 }}
            style={{
              flex: 1,
              minHeight: 32,
              paddingVertical: 5,
              paddingHorizontal: 4,
              borderRadius: 7,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: selected ? (dark ? "#636366" : "#FFFFFF") : "transparent",
              shadowColor: "#000000",
              shadowOpacity: selected ? 0.12 : 0,
              shadowRadius: 4,
              shadowOffset: { width: 0, height: 2 },
            }}
          >
            <Label size={13} bold={selected} color={colors.text} style={SEGMENT_TEXT}>
              {option.label}
            </Label>
          </Pressable>
        );
      })}
    </View>
  );
}
export function Metric({
  label,
  value,
  unit,
  icon,
}: {
  label: string;
  value: string;
  unit?: string;
  icon: IconName;
}) {
  const { colors } = useTheme();
  return (
    <Card style={{ flex: 1, minWidth: 130, gap: 8 }}>
      <Icon name={icon} color={tokens.blue} />
      <Label muted size={12}>
        {label}
      </Label>
      <Text
        style={{
          color: colors.text,
          ...font(true),
          fontSize: 27,
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
        <Text style={{ fontSize: 13 }}> {unit}</Text>
      </Text>
    </Card>
  );
}
const styles = StyleSheet.create({
  card: IOS
    ? { borderRadius: 14, borderWidth: 0, padding: 16, gap: 14 }
    : { borderRadius: 24, borderWidth: 1, padding: 20, gap: 16 },
});
