import { Bell, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  HashRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { reviewRequest as json } from "./preview-api";
import "@fontsource-variable/manrope";
import "../../src/styles.css";
import "../../src/discovery/discovery.css";
import "../../src/ui/shell.css";
import "../../src/screen-cards/screen.css";
import "./review.css";
import { type Mode, modes, sections } from "../../src/navigation/sections";
import { CaseMedia, detailPath, type ScreenRecord } from "../../src/screen-cards/ScreenCard";
import { type Position, ScreenDeck, type Source } from "../../src/screen-cards/ScreenDeck";
import { useTelegramBack } from "../../src/telegram/useTelegramBack";
import { fitViewport } from "../../src/telegram/viewport";
import { BottomSheet } from "../../src/ui/BottomSheet";
import { FilterChip, SearchBar } from "../../src/ui/CatalogControls";
import { Icon } from "../../src/ui/Icon";

type Catalog = "feed" | "portfolio" | "specialists" | "cases";
type Settings = { q: string; kind: string; status: string; work: string };
const blank: Settings = { q: "", kind: "", status: "", work: "" };
function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(sessionStorage.getItem("screen-review:" + key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    sessionStorage.setItem("screen-review:" + key, JSON.stringify(value));
  } catch {}
}
function button(text: string, choose: () => void, active: boolean) {
  return (
    <FilterChip key={text} choose={choose} active={active}>
      {text}
    </FilterChip>
  );
}
function CatalogView({ mode, catalog }: { mode: Mode; catalog: Catalog }) {
  const navigate = useNavigate();
  const context = mode + "/" + catalog;
  const [settings, setSettings] = useState<Settings>(() => stored(context, blank));
  const [panel, setPanel] = useState<"filters" | "notices" | null>(null);
  const [draft, setDraft] = useState("");
  const [dark, setDark] = useState(() => document.documentElement.dataset.telegramTheme === "dark");
  const isCase = catalog === "portfolio" || catalog === "cases";
  const advanced = isCase ? "status" : "work";
  const query = new URLSearchParams({ catalog, mode, ...settings }).toString();
  const posKey = "position:" + context;
  const remember = useCallback((pos: Position) => save(posKey, pos), [posKey]);
  const source: Source = useMemo(
    () => ({
      page: (index, signal, anchor) =>
        json(
          "/api/catalog?" +
            query +
            "&offset=" +
            index +
            (anchor ? "&anchor=" + encodeURIComponent(anchor) : ""),
          { signal },
        ),
      mark: (row, on) =>
        json("/api/marks/" + mode + "/" + row.id, { method: on ? "PUT" : "DELETE" }),
    }),
    [query, mode],
  );
  const change = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    if (JSON.stringify(next) === JSON.stringify(settings)) return;
    save(posKey, { index: 0 });
    save(context, next);
    setSettings(next);
  };
  function move(m: Mode, c: Catalog) {
    save("last:" + m, c);
    navigate("/" + m + "/" + c);
  }
  function show(r: ScreenRecord) {
    save("return", "/" + context);
    navigate(detailPath(r), { state: { from: "/" + context } });
  }
  return (
    <main className="sc-app catalog-page" aria-label="Каталог">
      <header className="sc-head">
        <fieldset className="modes" data-mode={mode} aria-label="Режим использования">
          {(["work", "hire"] as const).map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={mode === m}
              onClick={() => move(m, stored("last:" + m, m === "work" ? "feed" : "specialists"))}
            >
              {modes[m]}
            </button>
          ))}
        </fieldset>
        <div className="sc-tools">
          <button
            className="header-icon"
            type="button"
            aria-label={dark ? "Светлая тема" : "Тёмная тема"}
            onClick={() => {
              const val = !dark;
              document.documentElement.dataset.telegramTheme = val ? "dark" : "light";
              save("theme", val ? "dark" : "light");
              setDark(val);
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <button
            type="button"
            className="header-icon"
            aria-label="Уведомления"
            onClick={() => setPanel("notices")}
          >
            <Bell />
          </button>
        </div>
      </header>
      <div className="sc-controls">
        <SearchBar
          label={
            isCase
              ? "Поиск по кейсам"
              : catalog === "feed"
                ? "Должность, команда или навык"
                : "Должность или компетенция"
          }
          value={settings.q}
          change={(q) => change({ q })}
          open={() => {
            setDraft(settings[advanced]);
            setPanel("filters");
          }}
          expanded={panel === "filters"}
          filtered={!!settings[advanced]}
        />
        <fieldset className="filter-tabs" aria-label="Категории">
          {catalog === "feed"
            ? [
                ["Для тебя", ""],
                ["Работа", "job"],
                ["Проекты", "project"],
              ].map(([t, k]) => button(t, () => change({ kind: k }), settings.kind === k))
            : mode === "hire"
              ? [
                  ["Резюме", "specialists"],
                  ["Кейсы", "cases"],
                ].map(([t, c]) => button(t, () => move(mode, c as Catalog), catalog === c))
              : [
                  ["Все", ""],
                  ["В процессе", "В процессе"],
                  ["Завершённые", "Завершён"],
                ].map(([t, s]) => button(t, () => change({ status: s }), settings.status === s))}
        </fieldset>
      </div>
      <ScreenDeck
        key={query}
        source={source}
        initial={stored(posKey, { index: 0 })}
        remember={remember}
        href={(r) => "#" + detailPath(r)}
        open={show}
      />
      <nav className="sc-nav" aria-label="Разделы приложения">
        {sections[mode].map((s) => {
          const available = ["feed", "portfolio", "specialists"].includes(s.slug);
          return (
            <button
              type="button"
              key={s.slug}
              disabled={!available}
              aria-current={
                s.slug === catalog || (s.slug === "specialists" && catalog === "cases")
                  ? "page"
                  : undefined
              }
              onClick={() => move(mode, s.slug as Catalog)}
              title={available ? undefined : "За пределами визуальной приёмки"}
            >
              <Icon name={s.icon} />
              <span>{s.title}</span>
            </button>
          );
        })}
      </nav>
      {panel === "notices" && (
        <BottomSheet title="Уведомления" close={() => setPanel(null)}>
          <p className="sc-panel">В тестовой базе нет уведомлений.</p>
        </BottomSheet>
      )}
      {panel === "filters" && (
        <BottomSheet title="Фильтры" close={() => setPanel(null)}>
          <form
            className="sc-panel"
            onSubmit={(e) => {
              e.preventDefault();
              change({ [advanced]: draft });
              setPanel(null);
            }}
          >
            <label>
              {isCase ? "Состояние работы" : "Формат работы"}
              <select value={draft} onChange={(e) => setDraft(e.target.value)}>
                <option value="">Все варианты</option>
                {(isCase ? ["В процессе", "Завершён"] : ["Удалённо", "Гибрид", "Офис"]).map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <button className="button primary" type="submit">
              Применить
            </button>
          </form>
        </BottomSheet>
      )}
    </main>
  );
}
function Detail() {
  const { id } = useParams(),
    navigate = useNavigate(),
    loc = useLocation();
  const [r, setRow] = useState<ScreenRecord | null>(null),
    [error, fail] = useState(false);
  const back = () => {
    if (loc.state?.from) navigate(-1);
    else navigate(stored("return", "/work/feed"), { replace: true });
  };
  useTelegramBack(back, 2, true);
  useEffect(() => {
    let ctl = new AbortController();
    const refresh = () => {
      if (document.hidden) return;
      ctl.abort();
      ctl = new AbortController();
      const { signal } = ctl;
      setRow(null);
      fail(false);
      json("/api/item/" + encodeURIComponent(id || ""), { signal })
        .then((v) => {
          if (!signal.aborted) setRow(v);
        })
        .catch(() => {
          if (!signal.aborted) fail(true);
        });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      ctl.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [id]);
  return (
    <main className="sc-detail">
      <button type="button" onClick={back}>
        ← Назад
      </button>
      {error ? (
        <p role="alert">Материал недоступен.</p>
      ) : !r ? (
        <p>Загрузка…</p>
      ) : (
        <>
          <p>{r.author}</p>
          <h1>{r.title}</h1>
          {r.direction && <p>{r.direction}</p>}
          {r.role && <p>{r.role}</p>}
          {r.media &&
            (r.media.type === "video" ? (
              <video controls playsInline preload="none" src={r.media.src} aria-label={r.media.alt}>
                <track kind="captions" />
              </video>
            ) : (
              <CaseMedia media={r.media} />
            ))}
          {r.photo && (
            <img className="sc-photo" src={r.photo} alt={"Фотография из резюме " + r.author} />
          )}
          {r.pay?.map((p) => (
            <p key={p.kind}>
              {p.value} · {p.terms}
            </p>
          ))}
          {r.metric && (
            <p>
              {r.metric.value} · {r.metric.label}
            </p>
          )}
          {[
            r.experience,
            r.stage,
            r.tags?.join(" · "),
            r.location,
            r.summary,
            r.context,
            r.contribution,
            r.outcome,
            r.detail,
            r.recent,
            r.skills?.join(" / "),
            !r.source && r.selection,
            !r.source && r.reply,
            r.status,
          ]
            .filter(Boolean)
            .map((v) => (
              <p key={String(v)}>{v}</p>
            ))}
          {r.stages?.map(([t, desc]) => (
            <section key={t}>
              <h2>{t}</h2>
              <p>{desc}</p>
            </section>
          ))}
          {r.source && <p>Источник · {r.source}</p>}
          {r.source && r.url && /^https?:\/\//.test(r.url) && (
            <a href={r.url} target="_blank" rel="noopener noreferrer">
              Открыть сайт источника ↗
            </a>
          )}
        </>
      )}
    </main>
  );
}
function App() {
  const { pathname } = useLocation();
  useEffect(fitViewport, []);
  return (
    <Routes>
      {(["feed", "portfolio", "specialists", "cases"] as const).map((c) => {
        const mode = c === "feed" || c === "portfolio" ? "work" : "hire";
        return (
          <Route
            key={c}
            path={"/" + mode + "/" + c}
            element={<CatalogView key={pathname} mode={mode} catalog={c} />}
          />
        );
      })}
      {["offers", "external", "resumes", "portfolio"].map((p) => (
        <Route key={p} path={"/" + p + "/:id"} element={<Detail key={pathname} />} />
      ))}
      <Route path="*" element={<Navigate to="/work/feed" replace />} />
    </Routes>
  );
}
document.documentElement.dataset.telegramTheme = stored(
  "theme",
  window.Telegram?.WebApp?.colorScheme ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
);
createRoot(document.getElementById("root")!).render(
  <HashRouter>
    <App />
  </HashRouter>,
);
