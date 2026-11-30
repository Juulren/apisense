import { View } from "react-native";
import { Card, Label, Row } from "./ui";
import { Fold } from "./ui/Fold";
import { useTheme } from "./ui/theme";
import { useApp } from "../state/AppProvider";
import {
  isAlert,
  dayLabel,
  messageDays,
  timelineSummary,
  verdictDays,
  verdictSummary,
  type DayStatus,
  type VerdictDay,
} from "../services/NodeStatus";
import { clockText } from "../services/AlertEpisodes";

const statusText: Record<DayStatus, string> = {
  none: "sin datos",
  learning: "aprendiendo (aún no juzga)",
  usual: "sonido habitual",
  different: "sonido diferente",
};

/** One day: when its latest message arrived, what it held and its latest alerts, newest first. */
function DayMessages({ day }: { day: VerdictDay }) {
  return (
    <View style={{ gap: 4 }}>
      <Label bold size={13}>
        {dayLabel(day.key)}
        {day.lastAt ? ` ${clockText(day.lastAt)}` : ""} · {statusText[day.status]} ·{" "}
        {day.count} {day.count === 1 ? "mensaje" : "mensajes"}
      </Label>
      {day.verdicts
        .filter((v) => isAlert(v))
        .slice(0, 5)
        .map((v) => (
          <Label key={v.id} muted size={13}>
            {verdictSummary(v)}
          </Label>
        ))}
    </View>
  );
}

/**
 * The last 14 days of what the node reported for one hive. Each cell is the
 * worst message of that day; the text below repeats it, so colour is never the
 * only signal. The latest days are listed; the earlier ones stay folded.
 */
export function VerdictTimeline({ hiveId }: { hiveId: string }) {
  const { data } = useApp();
  const { colors } = useTheme();
  const days = verdictDays(data.verdictStats, data.verdicts, hiveId);
  const total = days.reduce((sum, d) => sum + d.count, 0);
  if (total === 0) return null;
  const fill: Record<DayStatus, string> = {
    none: colors.border,
    learning: colors.soft,
    usual: "#10B981",
    different: "#D97706",
  };
  const { recent, earlier } = messageDays(days);
  return (
    <>
      <Card style={{ gap: 10 }}>
        <Label bold>Últimos 14 días</Label>
        <View
          accessible
          accessibilityLabel={`Últimos 14 días. ${timelineSummary(days)}`}
          style={{ flexDirection: "row", gap: 4 }}
        >
          {days.map((d) => (
            <View
              key={d.key}
              testID={`timeline-${d.key}`}
              style={{
                flex: 1,
                minHeight: 36,
                borderRadius: 6,
                backgroundColor: fill[d.status],
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {d.status === "different" ? (
                <Label bold size={12} color="#FFFFFF">
                  !
                </Label>
              ) : null}
            </View>
          ))}
        </View>
        <Row>
          <Label muted size={12} style={{ flex: 1 }}>
            {dayLabel(days[0]!.key)}
          </Label>
          <Label muted size={12}>
            hoy
          </Label>
        </Row>
        <Label muted size={13}>
          {timelineSummary(days)}
        </Label>
        {recent.map((d) => (
          <DayMessages key={d.key} day={d} />
        ))}
      </Card>
      {earlier.length ? (
        <Fold title="Días anteriores" testID="fold-node-messages">
          <Card style={{ gap: 10 }}>
            {earlier.map((d) => (
              <DayMessages key={d.key} day={d} />
            ))}
          </Card>
        </Fold>
      ) : null}
    </>
  );
}
