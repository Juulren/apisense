import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useApp } from "./AppProvider";
import { NO_PERMISSION } from "../services/Admin";

/**
 * Something read from the server and held only while the screen exists. Asked
 * again when the screen comes back, on pull to refresh and on `retry`. `key`
 * names what is asked for: another key never shows the previous answer.
 */
export function useRemote<T>(key: string, load: () => Promise<T>) {
  const app = useApp();
  const [round, setRound] = useState(0);
  const [state, setState] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>({ key });
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      load()
        .then((data) => {
          if (!cancelled) setState({ key, data });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const text = error instanceof Error ? error.message : String(error);
          // What was already shown stays, with the reason it could not renew,
          // unless the reason is that it may no longer be seen.
          setState((old) => ({
            key,
            data:
              old.key === key && text !== NO_PERMISSION ? old.data : undefined,
            error: text,
          }));
        });
      return () => {
        cancelled = true;
      };
      // `load` is rebuilt on every render; `key` says when it really changes.
    }, [key, round, app.reloads]),
  );
  const current = state.key === key ? state : { key };
  return {
    data: "data" in current ? current.data : undefined,
    error: "error" in current ? current.error : undefined,
    retry: () => setRound((n) => n + 1),
  };
}
