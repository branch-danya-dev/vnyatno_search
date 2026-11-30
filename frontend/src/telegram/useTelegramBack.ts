import { useEffectEvent, useLayoutEffect } from "react";
import { telegramApp } from "./webapp";

// A sheet or editor takes precedence over returning to the previous route.
const actions = new Map<() => void, number>();
function goBack() {
  const top = [...actions].sort((a, b) => b[1] - a[1])[0];
  top?.[0]();
}

export function useTelegramBack(action: () => void, priority: number, enabled: boolean) {
  const run = useEffectEvent(action);
  // Keep the native action in sync with the visible editor, including rapid Back taps.
  useLayoutEffect(() => {
    const app = telegramApp();
    const back = app?.BackButton;
    if (!enabled || !back || !app.isVersionAtLeast("6.1")) return;
    const callback = () => run();
    if (actions.size === 0) {
      back.onClick(goBack);
      back.show();
    }
    actions.set(callback, priority);
    return () => {
      actions.delete(callback);
      if (actions.size === 0) {
        back.offClick(goBack);
        back.hide();
      }
    };
  }, [enabled, priority]);
}
