import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { myAccess, NO_ACCESS, type Access } from "../services/Admin";
import { useApp } from "./AppProvider";
import { adminClient } from "./adminClient";

// Kept in memory only, so the Administración row does not blink. Tied to one
// account: another one signing in never inherits it.
let remembered: { userId: string; access: Access } | null = null;

/**
 * The signed-in account's role, asked again each time the screen is shown. It
 * only decides what is shown: the server checks every action itself. Offline and
 * in the demo there is no administration.
 */
export function useAccess() {
  const app = useApp();
  const userId =
    app.workspace && !app.workspace.demo ? app.workspace.userId : null;
  const offline = app.data.settings.offline === "1";
  const [answer, setAnswer] = useState(remembered);
  useFocusEffect(
    useCallback(() => {
      if (!userId || offline) return;
      let cancelled = false;
      void myAccess(adminClient(), userId)
        .then((access) => {
          remembered = { userId, access };
          if (!cancelled) setAnswer(remembered);
        })
        .catch(() => {
          // No answer: keep what was known for this account, if anything.
          if (!cancelled)
            setAnswer(
              remembered?.userId === userId
                ? remembered
                : { userId, access: NO_ACCESS },
            );
        });
      return () => {
        cancelled = true;
      };
    }, [userId, offline, app.reloads]),
  );
  if (!userId || offline) return { access: NO_ACCESS, ready: true, offline };
  const known = answer?.userId === userId ? answer.access : null;
  return { access: known ?? NO_ACCESS, ready: known !== null, offline };
}
