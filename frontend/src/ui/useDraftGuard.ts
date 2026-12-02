import { type RefObject, useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { telegramApp } from "../telegram/webapp";
export function useDraftGuard(dirty: boolean, pending: RefObject<boolean>) {
  const allow = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (currentLocation.pathname === nextLocation.pathname) {
      const a = new URLSearchParams(currentLocation.search),
        b = new URLSearchParams(nextLocation.search);
      if (a.get("section") !== b.get("section")) {
        a.delete("section");
        b.delete("section");
        if (a.toString() === b.toString()) return false;
      }
    }
    return !allow.current && (dirty || pending.current);
  });
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (!pending.current && window.confirm("Выйти без сохранения изменений?")) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, pending]);
  useClosingWarning(dirty);
  return allow;
}

export function useClosingWarning(dirty: boolean) {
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
}
