import { useEffect, useState } from "react";
import { ApiError, verifyTelegram } from "../api/client";
import { connectTelegram, telegramApp } from "./webapp";

function Verification({ initData, retry }: { initData: string; retry: () => void }) {
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    verifyTelegram(initData, controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        setError(reason instanceof ApiError ? reason.message : "Не удалось связаться с сервером.");
      }
    });
    return () => controller.abort();
  }, [initData]);

  if (!error) return null;
  return (
    <div className="notice" role="alert">
      <span>{error}</span>
      <button type="button" onClick={retry}>
        Повторить
      </button>
    </div>
  );
}

export function TelegramStatus() {
  const app = telegramApp();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (app) return connectTelegram(app);
  }, [app]);
  if (!app) return null;
  if (!app.initData)
    return <p role="alert">Для входа откройте приложение кнопкой в личном чате с ботом.</p>;
  return (
    <Verification key={attempt} initData={app.initData} retry={() => setAttempt(attempt + 1)} />
  );
}
