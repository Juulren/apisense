import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ActivityIndicator, View } from "react-native";
import { BottomNav } from "../components/ui/BottomNav";
import { IOS } from "../components/ui/platform";
import { ThemeProvider, useTheme } from "../components/ui/theme";
import { AppProvider } from "../state/AppProvider";
import { usePushRegistration } from "../state/usePush";
import { useReminderSchedule } from "../state/useReminders";

// Screens opened from another one.
const DRILL_INS = [
  "hive/[id]",
  "inspection",
  "pairing",
  "rename-hive",
  "settings/location",
  "settings/account",
  "settings/apiary",
  "admin/index",
  "admin/user/[id]",
  "settings/report",
  "admin/reports",
  "admin/hive",
  "forgot-password",
  "ui-catalog",
];
// On iPhone they come in the system's way and a swipe from the edge goes back.
// The swipe is off elsewhere: the three main screens share the stack, and it
// would jump to the tab visited before.
const drillIn = IOS
  ? ({ animation: "default", gestureEnabled: true } as const)
  : ({ animation: "slide_from_right", animationDuration: 250 } as const);

// Peer destinations (the bottom bar) cross-fade, like Material "fade through".
// Drill-in screens slide in. The bar lives here, outside the Stack, so it stays
// put while only the content animates.
function Shell() {
  const { colors } = useTheme();
  usePushRegistration();
  useReminderSchedule();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flex: 1 }}>
        <Stack
          screenOptions={{
            headerShown: false,
            animation: "fade",
            animationDuration: 200,
            contentStyle: { backgroundColor: colors.background },
            gestureEnabled: !IOS,
          }}
        >
          {DRILL_INS.map((name) => (
            <Stack.Screen key={name} name={name} options={drillIn} />
          ))}
        </Stack>
      </View>
      <BottomNav />
    </View>
  );
}

export default function Layout() {
  const [loaded, error] = useFonts({
    Jakarta: require("@expo-google-fonts/plus-jakarta-sans/400Regular/PlusJakartaSans_400Regular.ttf"),
    JakartaBold: require("@expo-google-fonts/plus-jakarta-sans/700Bold/PlusJakartaSans_700Bold.ttf"),
  });
  if (!loaded && !error)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator accessibilityLabel="Cargando tipografía" />
      </View>
    );
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppProvider>
          <Shell />
        </AppProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
