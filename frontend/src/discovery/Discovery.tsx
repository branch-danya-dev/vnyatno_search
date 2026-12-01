import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { problem, RequestError, usePrivateRequest } from "../api/private";
import { useAccount } from "../api/session";
import { Bookmark } from "../favorites/store";
import { day, type OfferHit } from "../offer/model";
import { OfferCard } from "../offer/OfferPage";
import { SavedControls } from "../recommendations/Searches";
import { employment, formats, type ResumeData } from "../resume/model";
import { Photo } from "../resume/Photo";
import { FilterChip, SearchBar } from "../ui/CatalogControls";
import { FilterPanel } from "./FilterPanel";
import {
  type Catalog,
  type Context,
  type Filters,
  fields,
  invalid,
  normalize,
  read,
} from "./filters";
import "./discovery.css";

export interface ResumeHit
  extends Pick<
    ResumeData,
    | "position"
    | "first_name"
    | "last_name"
    | "salary"
    | "salary_period"
    | "currency"
    | "tax"
    | "employment"
    | "formats"
    | "skills"
    | "no_experience"
  > {
  id: string;
  has_photo: boolean;
  published_at: string;
  experience_months: number;
}
type Hit = (OfferHit | ResumeHit) & { reasons?: string[] };
interface Results {
  items: Hit[];
  total: number;
  size: number;
  page: number;
}
interface Choice {
  id: string;
  title: string;
}
export function ResumeCard({ row }: { row: ResumeHit }) {
  return (
    <article className="record-fields">
      <Photo row={row} published />
      <p>
        {row.first_name} {row.last_name}
      </p>
      <h2>{row.position}</h2>
      <strong>
        {row.salary === null
          ? "Ожидания по оплате не указаны"
          : `${row.salary.toLocaleString("ru-RU")} ${row.currency}${row.salary_period ? " / " + row.salary_period : ""} · ${row.tax === "net" ? "после налогов" : "до налогов"}`}
      </strong>
      <p>
        {row.no_experience
          ? "Без опыта работы"
          : row.experience_months
            ? `Стаж: ${row.experience_months} мес.`
            : "Стаж не указан"}
      </p>
      {row.skills.length > 0 && <p>{row.skills.slice(0, 6).join(" · ")}</p>}
      <p>
        {[...row.formats.map((k) => formats[k]), ...row.employment.map((k) => employment[k])].join(
          " · ",
        )}
      </p>
      <small>Опубликовано {day(row.published_at)}</small>
    </article>
  );
}
export function Discovery({ catalog }: { catalog: Catalog }) {
  const owner = useAccount()?.session.account_id;
  const key = "vnyatno:discovery:1:" + (owner ?? "browser") + ":" + catalog;
  return <CatalogPage key={key} catalog={catalog} storageKey={key} />;
}
function CatalogPage({ catalog, storageKey }: { catalog: Catalog; storageKey: string }) {
  const navigate = useNavigate();
  const work = catalog === "offers",
    request = usePrivateRequest();
  const [ctx, set] = useState<Context>(() => read(storageKey, catalog)),
    [settledText, setSettledText] = useState(ctx.q);
  const [open, toggle] = useState(false),
    [choices, setChoices] = useState<Choice[] | null>(null),
    [sourceError, sourceFail] = useState("");
  const [attempt, retry] = useState(0),
    [result, setResult] = useState<Results | null>(null),
    [error, fail] = useState(""),
    [loading, busy] = useState(true);
  const root = useRef<HTMLDivElement>(null),
    restored = useRef(false),
    scroll = useRef(0);
  useEffect(() => {
    try {
      scroll.current = Number(sessionStorage.getItem(storageKey + ":scroll")) || 0;
    } catch {}
    const area = root.current?.closest(".scroll-area");
    const save = () => {
      if (restored.current && area) {
        scroll.current = area.scrollTop;
        try {
          sessionStorage.setItem(storageKey + ":scroll", String(scroll.current));
        } catch {}
      }
    };
    area?.addEventListener("scroll", save, { passive: true });
    return () => area?.removeEventListener("scroll", save);
  }, [storageKey]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(ctx));
    } catch {}
  }, [storageKey, ctx]);
  const change = useCallback(
    (patch: Partial<Context>) => {
      restored.current = false;
      scroll.current = 0;
      try {
        sessionStorage.removeItem(storageKey + ":scroll");
      } catch {}
      set((prev) => ({ ...prev, page: 1, ...patch }));
    },
    [storageKey],
  );
  useEffect(() => {
    if (settledText === ctx.q) return;
    const t = window.setTimeout(() => setSettledText(ctx.q), 230);
    return () => clearTimeout(t);
  }, [ctx.q, settledText]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) retry((x) => x + 1);
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Refresh after returning to the WebView or an explicit retry.
  useEffect(() => {
    if (!request || ctx.tab !== "personal") return;
    const c = new AbortController();
    sourceFail("");
    request("/api/v1/discovery/sources", { signal: c.signal })
      .then((v) => {
        if (c.signal.aborted) return;
        const list: Choice[] = work ? v.resumes : v.offers;
        setChoices(list);
        set((prev) => {
          const source =
            prev.source === null
              ? (work ? list[0]?.id : "") || ""
              : list.some((s) => s.id === prev.source)
                ? prev.source
                : "";
          return source === prev.source
            ? prev
            : { ...prev, source, page: prev.source === null ? prev.page : 1 };
        });
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          sourceFail(problem(e));
          setChoices([]);
        }
      });
    return () => c.abort();
  }, [request, ctx.tab, work, attempt]);
  const params = new URLSearchParams({ ...ctx.filters, page: String(ctx.page) });
  if (ctx.q.trim()) params.set("q", ctx.q.trim());
  if (ctx.tab === "personal" && ctx.source) params.set("source", ctx.source);
  if (work && (ctx.tab === "job" || ctx.tab === "project")) params.set("kind", ctx.tab);
  if (work && ctx.tab === "personal" && ctx.personalKind) params.set("kind", ctx.personalKind);
  const query = params.toString(),
    waiting =
      settledText !== ctx.q || (ctx.tab === "personal" && ctx.source === null && !sourceError);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry also refreshes this exact query.
  useEffect(() => {
    if (!request || waiting) return;
    const c = new AbortController();
    busy(true);
    fail("");
    request(`/api/v1/discovery/${catalog}?${query}`, { signal: c.signal })
      .then((v: Results) => {
        if (c.signal.aborted) return;
        const last = Math.max(1, Math.ceil(v.total / v.size));
        if (v.page > last) set((prev) => ({ ...prev, page: last }));
        else {
          setResult(v);
          busy(false);
        }
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        if (e instanceof RequestError && e.code === "source_unavailable") {
          set((prev) => ({ ...prev, source: "", page: 1 }));
          retry((x) => x + 1);
          return;
        }
        fail(problem(e));
        setResult(null);
        busy(false);
      });
    return () => c.abort();
  }, [request, waiting, catalog, query, attempt]);
  useEffect(() => {
    if (result && !loading && !restored.current) {
      const frame = requestAnimationFrame(() => {
        root.current?.closest(".scroll-area")?.scrollTo(0, scroll.current);
        restored.current = true;
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [result, loading]);
  const labels = work
    ? [
        ["personal", "Для тебя"],
        ["job", "Работа"],
        ["project", "Проекты"],
      ]
    : [
        ["personal", "Для тебя"],
        ["all", "Резюме"],
      ];
  const definitions = fields(catalog, ctx.tab, ctx.filters);
  function remove(key: string) {
    const f = { ...ctx.filters };
    delete f[key];
    if (invalid(f)) {
      delete f.salary;
      if (f.sort === "pay") delete f.sort;
    }
    change({ filters: f });
  }
  const filtered = Boolean(
    ctx.q || Object.keys(ctx.filters).length || ctx.tab === "job" || ctx.tab === "project",
  );
  const placeholder = work ? "Должность, команда или навык" : "Должность, специализация или навык";
  return (
    <div ref={root} className="discovery">
      <div className="catalog-controls">
        <SearchBar
          label={placeholder}
          value={ctx.q}
          change={(q) => change({ q })}
          open={() => toggle(true)}
          expanded={open}
          filtered={!!Object.keys(ctx.filters).length}
        />
        <fieldset className="filter-tabs" aria-label="Категории">
          {labels.map(([key, label]) => (
            <FilterChip
              key={key}
              active={ctx.tab === key}
              choose={() => {
                if (key !== ctx.tab)
                  change({
                    tab: key,
                    personalKind: undefined,
                    filters: normalize(catalog, key, ctx.filters),
                  });
              }}
            >
              {label}
            </FilterChip>
          ))}
          {!work && (
            <button
              className="button filter-tab"
              type="button"
              aria-pressed={false}
              onClick={() => navigate("/hire/specialists?view=cases")}
            >
              Кейсы
            </button>
          )}
        </fieldset>
      </div>
      {ctx.tab === "personal" &&
        request &&
        (choices?.length ? (
          <label className="record-field">
            <span id="source-name">{work ? "Подборка по резюме" : "Подборка по предложению"}</span>
            <select
              aria-labelledby="source-name"
              value={ctx.source || ""}
              onChange={(e) => change({ source: e.target.value })}
            >
              <option value="">Общий каталог</option>
              {choices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title || "Резюме без названия"}
                </option>
              ))}
            </select>
          </label>
        ) : null)}
      {sourceError && ctx.tab === "personal" && (
        <p role="alert">
          {sourceError}{" "}
          <button type="button" className="button quiet" onClick={() => retry((x) => x + 1)}>
            Обновить подборку
          </button>
        </p>
      )}
      {ctx.tab === "personal" && ctx.personalKind && (
        <button
          className="button outline"
          type="button"
          onClick={() => change({ personalKind: undefined })}
        >
          {ctx.personalKind === "job" ? "Работа" : "Проекты"} ×
        </button>
      )}
      {!!Object.keys(ctx.filters).length && (
        <div className="record-actions">
          {definitions.map(
            (f) =>
              ctx.filters[f.key] && (
                <button
                  className="button outline"
                  type="button"
                  key={f.key}
                  onClick={() => remove(f.key)}
                >
                  {f.label} · {f.options?.[ctx.filters[f.key]] || ctx.filters[f.key]} ×
                </button>
              ),
          )}
        </div>
      )}
      {!request ? (
        <p>Откройте каталог через Telegram.</p>
      ) : error ? (
        <div role="alert">
          {error}{" "}
          <button type="button" className="button quiet" onClick={() => retry((x) => x + 1)}>
            Повторить
          </button>
        </div>
      ) : (
        <>
          {(loading || waiting || !!result?.total) && (
            <p className="catalog-count" role="status">
              {loading || waiting
                ? ctx.page > 1
                  ? "Загрузка страницы…"
                  : "Загрузка каталога…"
                : `Найдено: ${result?.total ?? 0}`}
            </p>
          )}
          {!waiting && !loading && result && !result.total && (
            <p>
              {filtered
                ? "По этим условиям ничего не найдено."
                : work
                  ? "Опубликованных предложений пока нет."
                  : "Опубликованных резюме пока нет."}
            </p>
          )}
          {!waiting &&
            !loading &&
            result?.items.map((r) => (
              <div className="record-card saved-card" key={r.id}>
                <Link
                  className="discovery-item"
                  state={{ favoriteMode: work ? "work" : "hire" }}
                  to={`/${"external_source" in r && r.external_source ? "external" : catalog}/${r.id}`}
                >
                  {"kind" in r ? <OfferCard row={r} /> : <ResumeCard row={r} />}
                  {ctx.tab === "personal" && !!r.reasons?.length && (
                    <small>{r.reasons.join(" · ")}</small>
                  )}
                </Link>
                <Bookmark
                  mode={work ? "work" : "hire"}
                  kind={
                    "external_source" in r && r.external_source
                      ? "external"
                      : work
                        ? "offer"
                        : "resume"
                  }
                  id={r.id}
                />
              </div>
            ))}
          {!waiting && !loading && result && result.total > result.size && (
            <div className="record-actions">
              <button
                className="button outline"
                type="button"
                disabled={ctx.page <= 1}
                onClick={() => change({ page: ctx.page - 1 })}
              >
                Предыдущая
              </button>
              <span>
                Страница {ctx.page} из {Math.ceil(result.total / result.size)}
              </span>
              <button
                className="button outline"
                type="button"
                disabled={ctx.page * result.size >= result.total}
                onClick={() => change({ page: ctx.page + 1 })}
              >
                Следующая
              </button>
            </div>
          )}
        </>
      )}
      {open && (
        <FilterPanel
          catalog={catalog}
          tab={ctx.tab}
          initial={ctx.filters}
          saved={
            request
              ? (values, validate) => (
                  <SavedControls
                    mode={work ? "work" : "hire"}
                    q={ctx.q}
                    tab={ctx.tab}
                    personalKind={ctx.personalKind}
                    source={ctx.tab === "personal" ? ctx.source : null}
                    filters={values}
                    validate={validate}
                    restore={(next) => {
                      change(next);
                      toggle(false);
                    }}
                  />
                )
              : undefined
          }
          apply={(f: Filters) => {
            change({ filters: f });
            toggle(false);
          }}
          close={() => toggle(false)}
        />
      )}
    </div>
  );
}
