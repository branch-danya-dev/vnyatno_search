import { type RefObject, useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { telegramApp } from "../telegram/webapp";
export function useDraftGuard(dirty: boolean, pending: RefObject<boolean>) {
  const allow = useRef(false);
  const blocker = useBlocker(() => !allow.current && (dirty || pending.current));
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (!pending.current && window.confirm("Выйти без сохранения изменений?")) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, pending]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    const app = telegramApp();
    if (app?.isVersionAtLeast("6.2")) app.enableClosingConfirmation?.();
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (app?.isVersionAtLeast("6.2")) app.disableClosingConfirmation?.();
    };
  }, [dirty]);

  return allow;
}
