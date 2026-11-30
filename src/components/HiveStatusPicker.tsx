import { Pressable, View } from "react-native";
import { Card, Icon, Label, Row } from "./ui";
import { useTheme } from "./ui/theme";
import { hiveSigns, TINT, useHiveLook } from "./hiveLook";
import { hiveStateLabels } from "../services/HiveStatus";
import { manualStates, setHiveMark, type ManualState } from "../services/HiveMarks";
import { pendingAlerts } from "../services/EdgeVerdicts";
import { useApp } from "../state/AppProvider";
import { useHiveReview } from "../state/useHiveReview";
import { useTask } from "../state/useTask";
import { useDoneSound } from "../state/useDoneSound";
import type { Hive } from "../db/types";

/** "Estado": shown only with the automatic state off. One touch, no confirmation. */
export function HiveStatusPicker({ hive }: { hive: Hive }) {
  const app = useApp(),
    task = useTask(),
    done = useDoneSound();
  const { colors } = useTheme();
  const look = useHiveLook();
  const current = useHiveReview()(hive).state;
  const alerting = pendingAlerts(app.data.verdicts).some((v) => v.hive_id === hive.id);
  const choose = (state: ManualState) =>
    task.run(async () => {
      if (!app.workspace) return;
      await setHiveMark(app.workspace.repo, app.data.verdicts, hive.id, state);
      await app.refresh();
      done();
    });
  return (
    <Card style={{ padding: 16, gap: 10 }}>
      <Label bold accessibilityRole="header">
        Estado
      </Label>
      <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
        {[manualStates.slice(0, 2), manualStates.slice(2)].map((pair) => (
          <Row key={pair[0]} style={{ alignItems: "stretch", gap: 8 }}>
            {pair.map((state) => {
              const selected = current === state;
              const ink = selected ? look[state].ink : colors.text;
              return (
                <Pressable
                  key={state}
                  testID={`status-${state}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: task.busy }}
                  accessibilityLabel={hiveStateLabels[state]}
                  disabled={task.busy}
                  onPress={() => choose(state)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 56,
                    padding: 8,
                    borderRadius: 12,
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? look[state].outline : colors.border,
                    backgroundColor: selected ? look[state].ink + TINT : colors.card,
                    opacity: pressed ? 0.7 : 1,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  })}
                >
                  <Icon name={hiveSigns[state]} size={20} color={ink} />
                  <Label bold size={13} color={ink} style={{ textAlign: "center" }}>
                    {hiveStateLabels[state]}
                  </Label>
                </Pressable>
              );
            })}
          </Row>
        ))}
      </View>
      <Label muted size={12}>
        {alerting
          ? "Elegir otro estado marca la alerta del nodo como atendida."
          : "Se queda como lo elijas. Una alerta nueva del nodo lo pone en rojo."}
      </Label>
      {task.message ? <Label accessibilityLiveRegion="polite">{task.message}</Label> : null}
    </Card>
  );
}
