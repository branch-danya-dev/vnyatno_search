import { useEffect, useState } from "react";
import { ApiError, verifyTelegram } from "../api/client";
import { connectTelegram, telegramApp } from "./webapp";

export function TelegramStatus() {
  const app = telegramApp();
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    if (app) return connectTelegram(app);
  }, [app]);

  useEffect(() => {
    if (!app?.initData) return;
    const controller = new AbortController();
    verifyTelegram(app.initData, controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        setError(reason instanceof ApiError ? reason.message : "Не удалось связаться с сервером.");
      }
    });
    return () => controller.abort();
  }, [app, attempt]);

  if (app && !app.initData) return <p role="alert">Для входа откройте приложение кнопкой в личном чате с ботом.</p>;
  if (!error) return null;
  return (
    <div className="notice" role="alert">
      <span>{error}</span>
      <button type="button" onClick={() => { setError(""); retry(attempt + 1); }}>Повторить</button>
    </div>
  );
}
