import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator } from "react-native";
import { AppScreen, Empty } from "./AppScreen";
import { Button, Label } from "./ui";
import { useAccess } from "../state/useAccess";
import { canView, NEEDS_INTERNET, type Access } from "../services/Admin";

/**
 * An administration screen: only online and only for who may look. Hiding it is
 * a courtesy; the server refuses everyone else on its own.
 */
export function AdminScreen({
  children,
  ...screen
}: Omit<ComponentProps<typeof AppScreen>, "children"> & {
  children: (access: Access) => ReactNode;
}) {
  const { access, ready, offline } = useAccess();
  return (
    <AppScreen back {...screen}>
      {offline ? (
        <Empty>{`${NEEDS_INTERNET} Apaga «Sin conexión» en Ajustes.`}</Empty>
      ) : !ready ? (
        <ActivityIndicator accessibilityLabel="Comprobando tu permiso" />
      ) : canView(access) ? (
        children(access)
      ) : (
        <Empty>No tienes permiso para esto.</Empty>
      )}
    </AppScreen>
  );
}

/** While something is on its way, or why it did not come. */
export function Pending({
  error,
  waiting,
  retry,
}: {
  error?: string;
  waiting: boolean;
  retry: () => void;
}) {
  if (error)
    return (
      <>
        <Label tone="warning">{error}</Label>
        <Button label="Reintentar" variant="secondary" onPress={retry} />
      </>
    );
  return waiting ? <ActivityIndicator accessibilityLabel="Cargando" /> : null;
}
