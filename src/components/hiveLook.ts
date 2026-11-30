import type { IconName } from "./ui";
import { tokens, useTheme } from "./ui/theme";
import type { HiveStateKey } from "../services/HiveStatus";

/** The label's tinted background: the state's own colour at 12 %. */
export const TINT = "1F";
/** Each state has its own sign, so colour is never the only difference. */
export const hiveSigns: Record<HiveStateKey, IconName> = {
  alert: "warning",
  stale: "cloud-off",
  pending: "schedule",
  unreviewed: "remove-circle-outline",
  reviewed: "check-box",
};

/** Outlines need 3:1 against the card, words 4.5:1 (docs/PLAN_COLMENAS_VISUAL.md). */
export function useHiveLook(): Record<HiveStateKey, { outline: string; ink: string }> {
  const { colors, dark } = useTheme();
  return {
    alert: { outline: dark ? colors.dangerText : tokens.danger, ink: colors.dangerText },
    pending: { outline: dark ? colors.amberText : tokens.honeyHover, ink: colors.amberText },
    reviewed: { outline: colors.greenText, ink: colors.greenText },
    unreviewed: { outline: colors.muted, ink: colors.muted },
    stale: { outline: colors.muted, ink: colors.muted },
  };
}
