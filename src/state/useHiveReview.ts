import { useApp } from "./AppProvider";
import { useNodeState } from "./useNodeState";
import { hiveReview } from "../services/HiveStatus";
import { hiveStatusSettings } from "../services/HiveMarks";
import type { Hive } from "../db/types";

/**
 * The word each hive's tile shows: worked out from the notes, the node's messages
 * and the apiary's reminder, or chosen by hand when the automatic state is off.
 */
export function useHiveReview() {
  const { data } = useApp();
  const nodes = useNodeState();
  const { auto, marks } = hiveStatusSettings(data.settings);
  return (hive: Hive) =>
    hiveReview({
      hiveId: hive.id,
      verdicts: data.verdicts,
      inspections: data.inspections,
      frequency:
        data.apiaries.find((a) => a.id === hive.apiary_id)?.checkin_frequency ?? "weekly",
      node: nodes.stateOf(hive.id),
      auto,
      mark: marks[hive.id],
    });
}
