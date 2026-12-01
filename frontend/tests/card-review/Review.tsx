import { useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Link, Route, Routes, useParams } from "react-router-dom";
import "@fontsource-variable/manrope";
import "../../src/styles.css";
import "../../src/ui/records.css";
import "../../src/favorites/favorites.css";
import "../../src/ui/shell.css";
import { SessionContext } from "../../src/api/session";
import { FavoriteProvider } from "../../src/favorites/store";
import { VacancyCard } from "../../src/offer/VacancyCard";
import { DraftStore } from "../../src/ui/drafts";
import { examples } from "./examples";
import "./review.css";

// This standalone fixture has no network access. The production card and favorite store
// use their usual routes against this in-memory transport for the duration of the review.
const saved = new Set<string>();
window.fetch = async (input, init) => {
  const path = String(input);
  const root = "/api/v1/me/favorites/work/";
  if (path === root + "states" && init?.method === "POST") {
    const { targets } = JSON.parse(String(init.body)) as {
      targets: { id: string; kind: string }[];
    };
    return Response.json({
      items: targets.map((t) => ({ ...t, saved: saved.has(t.kind + "/" + t.id) })),
    });
  }
  if (path.startsWith(root) && (init?.method === "PUT" || init?.method === "DELETE")) {
    const key = path.slice(root.length);
    if (init.method === "PUT") saved.add(key);
    else saved.delete(key);
    return new Response(null, { status: 204 });
  }
  throw new Error("Эта операция недоступна в демонстрации.");
};
const account = {
  session: {
    account_id: "ui04a-review",
    access_token: "offline-demo",
    expires_in: 3600,
    participant: { display_name: "Просмотр" },
  },
  drafts: new DraftStore(),
  expire() {},
  rename() {},
};
function Detail() {
  const { id } = useParams();
  const offer = examples.find((r) => r.id === id);
  return (
    <section className="review-detail">
      <Link to="/">← К предложениям</Link>
      {offer && (
        <>
          <p>{offer.team_name}</p>
          <h1>{offer.title}</h1>
          <p>{offer.brief}</p>
          {offer.external_source && <p>Источник вакансии · {offer.source_name}</p>}
        </>
      )}
    </section>
  );
}
function Review() {
  const [theme, setTheme] = useState(() =>
    matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  );
  document.documentElement.dataset.telegramTheme = theme;
  return (
    <main className="review">
      <header className="review-header">
        <h1>Предложения</h1>
        <fieldset aria-label="Тема">
          {(["light", "dark"] as const).map((t) => (
            <button type="button" aria-pressed={theme === t} onClick={() => setTheme(t)} key={t}>
              {t === "light" ? "Светлая" : "Тёмная"}
            </button>
          ))}
        </fieldset>
      </header>
      <Routes>
        <Route
          path="/"
          element={
            <>
              <p className="review-hint">
                Откройте предложение нажатием на карточку или стрелку. Закладка сохраняет его
                отдельно.
              </p>
              <div className="review-list">
                {examples.map((row) => (
                  <VacancyCard key={row.id} row={row} />
                ))}
              </div>
            </>
          }
        />
        <Route path="/offers/:id" element={<Detail />} />
        <Route path="/external/:id" element={<Detail />} />
      </Routes>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <HashRouter>
    <SessionContext.Provider value={account}>
      <FavoriteProvider>
        <Review />
      </FavoriteProvider>
    </SessionContext.Provider>
  </HashRouter>,
);
