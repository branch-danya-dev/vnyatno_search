import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { ApiError, verifyTelegram } from "../api/client";
import { type Session, SessionContext } from "../api/session";
import { connectTelegram, setTelegramSurface, telegramApp } from "../telegram/webapp";
import { Welcome } from "./Welcome";
import "./welcome.css";

type Verification =
  | { status: "ready"; session: Session | null }
  | { status: "pending" }
  | { status: "error"; message: string };

function alreadyVisited(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function EntryGate({ children }: { children: ReactNode }) {
  const app = telegramApp();
  const preview = !app && import.meta.env.DEV;
  const storageKey = preview ? "vnyatno.welcome.preview.v1" : "vnyatno.welcome.telegram.v1";
  const [visited, setVisited] = useState(() => alreadyVisited(storageKey));
  const [check, setCheck] = useState<Verification>(
    preview ? { status: "ready", session: null } : { status: "pending" },
  );
  const [request, setRequest] = useState(() => ({ initData: app?.initData, retry: false }));
  const [leaving, setLeaving] = useState(false);
  const admitted = visited && check.status === "ready";

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-welcome", !admitted);
    if (app) setTelegramSurface(app);
    return () => root.removeAttribute("data-welcome");
  }, [app, admitted]);

  useEffect(() => {
    if (app) return connectTelegram(app);
  }, [app]);

  useEffect(() => {
    if (preview) return;
    if (!request.initData) {
      setCheck({
        status: "error",
        message: "Для входа откройте приложение кнопкой в личном чате с ботом.",
      });
      return;
    }
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    async function verify(initData: string) {
      try {
        const session = await verifyTelegram(initData, controller.signal);
        if (active) setCheck({ status: "ready", session });
      } catch (error) {
        if (active)
          setCheck({
            status: "error",
            message:
              error instanceof ApiError
                ? error.message
                : "Не удалось связаться с сервером. Проверьте соединение и повторите попытку.",
          });
      } finally {
        window.clearTimeout(timer);
      }
    }
    void verify(request.initData);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [request, preview]);

  useEffect(() => {
    if (!leaving || check.status !== "ready") return;
    const timer = window.setTimeout(
      () => {
        try {
          localStorage.setItem(storageKey, "1");
        } catch {
          /* Continue for this visit when storage is unavailable. */
        }
        setVisited(true);
        setLeaving(false);
      },
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 140,
    );
    return () => window.clearTimeout(timer);
  }, [leaving, check.status, storageKey]);

  const session = check.status === "ready" ? check.session : null;
  const expire = useCallback(() => {
    if (!session) return;
    setCheck((current) =>
      current.status === "ready" && current.session === session
        ? { status: "error", message: "Сессия истекла. Повторите вход через Telegram." }
        : current,
    );
    setLeaving(false);
  }, [session]);
  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(expire, session.expires_in * 1000);
    return () => window.clearTimeout(timer);
  }, [session, expire]);

  if (admitted)
    return (
      <SessionContext.Provider value={session ? { session, expire } : null}>
        {children}
      </SessionContext.Provider>
    );
  if (visited && !request.retry && check.status === "pending") {
    return (
      <main className="entry-pending" aria-label="Вход" aria-busy="true">
        <div className="welcome-layout">
          <p className="welcome-brand">внятно.</p>
        </div>
      </main>
    );
  }
  return (
    <Welcome
      busy={check.status === "pending" || leaving}
      leaving={leaving}
      error={check.status === "error" ? check.message : undefined}
      activate={() => {
        if (check.status === "error") {
          setCheck({ status: "pending" });
          setRequest({ initData: telegramApp()?.initData, retry: true });
        } else if (check.status === "ready") setLeaving(true);
      }}
    />
  );
}
