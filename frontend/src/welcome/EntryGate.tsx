import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { ApiError, verifyTelegram } from "../api/client";
import { type Session, SessionContext } from "../api/session";
import {
  connectTelegram,
  launchCredentials,
  setTelegramSurface,
  telegramApp,
} from "../telegram/webapp";
import { DraftStore } from "../ui/drafts";
import { useClosingWarning } from "../ui/useDraftGuard";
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
  const [drafts] = useState(() => new DraftStore());
  const app = telegramApp();
  const preview = !app && import.meta.env.DEV;
  const storageKey = preview ? "vnyatno.welcome.preview.v1" : "vnyatno.welcome.telegram.v1";
  const [visited, setVisited] = useState(() => alreadyVisited(storageKey));
  const [check, setCheck] = useState<Verification>(
    preview ? { status: "ready", session: null } : { status: "pending" },
  );
  const [request, setRequest] = useState<{ initData: string; retry: boolean } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const admitted = visited && check.status === "ready";
  useClosingWarning(!admitted && drafts.pending);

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
    let previous = launchCredentials();
    setRequest({ initData: previous, retry: false });
    const reopen = () => {
      drafts.suspended = true;
      previous = launchCredentials();
      setLeaving(false);
      setCheck({ status: "pending" });
      setRequest({ initData: previous, retry: false });
    };
    const onHash = () => {
      if (
        new URLSearchParams(location.hash.slice(1)).has("tgWebAppData") &&
        launchCredentials() !== previous
      )
        reopen();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) reopen();
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("pageshow", onShow);
    };
  }, [preview, drafts]);

  useEffect(() => {
    if (preview || !request) return;
    const { initData } = request;
    if (!initData) {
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
        if (active) {
          drafts.authenticate(session.account_id);
          setCheck({ status: "ready", session });
        }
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
    void verify(initData);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [request, preview, drafts]);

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
  const token = session?.access_token;
  const expiresIn = session?.expires_in;
  const expire = useCallback(() => {
    if (!token) return;
    setCheck((current) => {
      if (current.status !== "ready" || current.session?.access_token !== token) return current;
      drafts.suspended = true;
      return { status: "error", message: "Сессия истекла. Повторите вход через Telegram." };
    });
    setLeaving(false);
  }, [token, drafts]);
  useEffect(() => {
    if (!expiresIn) return;
    const timer = window.setTimeout(expire, expiresIn * 1000);
    return () => window.clearTimeout(timer);
  }, [expiresIn, expire]);

  if (admitted)
    return (
      <SessionContext.Provider
        value={
          session
            ? {
                session,
                drafts,
                expire,
                rename: (name) =>
                  setCheck((current) =>
                    current.status === "ready" &&
                    current.session?.access_token === token &&
                    current.session
                      ? {
                          ...current,
                          session: { ...current.session, participant: { display_name: name } },
                        }
                      : current,
                  ),
              }
            : null
        }
      >
        {children}
      </SessionContext.Provider>
    );
  if (visited && !request?.retry && check.status === "pending") {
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
          setRequest({ initData: launchCredentials(), retry: true });
        } else if (check.status === "ready") setLeaving(true);
      }}
    />
  );
}
