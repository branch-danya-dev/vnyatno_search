import { useEffect, useEffectEvent } from "react";

// Only a private creation draft uses this hook. Manual edits to a completed
// record are submitted exclusively by its Save action.
export function useDraftAutosave(form: object | null, enabled: boolean, commit: () => void) {
  const persist = useEffectEvent(commit);
  useEffect(() => {
    if (!enabled || !form) return;
    const timeout = setTimeout(persist, 2500);
    return () => clearTimeout(timeout);
  }, [form, enabled]);
}
