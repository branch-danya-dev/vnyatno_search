import { useEffect, useEffectEvent } from "react";

// Only a private creation draft uses this hook. Manual edits to a completed
// record are submitted exclusively by its Save action.
export function useDraftAutosave(form: object | null, enabled: boolean, commit: () => void) {
  const persist = useEffectEvent(commit);
  useEffect(() => {
    if (!enabled || !form) return;
    let saved = false;
    const flush = () => {
      if (!saved) {
        saved = true;
        persist();
      }
    };
    const timeout = setTimeout(flush, 2500);
    const hide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [form, enabled]);
}
