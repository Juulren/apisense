import { useRef, useState } from "react";
import {
  ActionSheetIOS,
  findNodeHandle,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Icon, IconButton, Label, type IconName } from "./index";
import { useTheme } from "./theme";
import { IOS } from "./platform";

export interface MenuItem {
  label: string;
  icon: IconName;
  onPress: () => void;
  /** For what cannot be undone. */
  danger?: boolean;
  testID?: string;
}

/**
 * The three dots. Their options open next to them and close on a tap anywhere
 * else or with Android's Back, without moving the screen underneath. On iPhone
 * they are the system's action sheet.
 */
export function OverflowMenu({
  label,
  items,
  testID,
}: {
  label: string;
  items: MenuItem[];
  testID?: string;
}) {
  const { colors, dark } = useTheme();
  const { width } = useWindowDimensions();
  const anchor = useRef<View>(null);
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  const close = () => setPlace(null);
  const sheet = () => {
    const danger = items.findIndex((item) => item.danger);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...items.map((item) => item.label), "Cancelar"],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: danger >= 0 ? danger : undefined,
        userInterfaceStyle: dark ? "dark" : "light",
        // An iPad hangs the sheet from the button and fails without it.
        anchor: findNodeHandle(anchor.current) ?? undefined,
      },
      (chosen) => items[chosen]?.onPress(),
    );
  };
  const open = () =>
    IOS
      ? sheet()
      : anchor.current?.measureInWindow((x, y, w, h) =>
          setPlace({ top: y + h, right: Math.max(8, width - x - w) }),
        );
  return (
    // Not collapsed away by Android, so that it can be measured.
    <View ref={anchor} collapsable={false}>
      <IconButton
        testID={testID}
        icon="more-vert"
        label={label}
        expanded={place !== null}
        onPress={open}
      />
      <Modal
        visible={place !== null}
        transparent
        animationType="none"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={close}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cerrar opciones"
          onPress={close}
          style={[StyleSheet.absoluteFill, { backgroundColor: "#0000001F" }]}
        />
        <View
          accessibilityViewIsModal
          style={{
            position: "absolute",
            top: place?.top ?? 0,
            right: place?.right ?? 8,
            minWidth: 230,
            maxWidth: width - 16,
            paddingVertical: 6,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
            elevation: 8,
          }}
        >
          {items.map((item) => (
            <Pressable
              key={item.label}
              testID={item.testID}
              accessibilityRole="menuitem"
              accessibilityLabel={item.label}
              onPress={() => {
                close();
                // While the menu's window still has the focus, Android opens no keyboard.
                setTimeout(item.onPress, 150);
              }}
              style={({ pressed }) => ({
                minHeight: 52,
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 10,
                backgroundColor: pressed ? colors.soft : "transparent",
              })}
            >
              <Icon name={item.icon} size={22} color={item.danger ? colors.dangerText : colors.text} />
              <Label bold color={item.danger ? colors.dangerText : colors.text} style={{ flexShrink: 1 }}>
                {item.label}
              </Label>
            </Pressable>
          ))}
        </View>
      </Modal>
    </View>
  );
}
