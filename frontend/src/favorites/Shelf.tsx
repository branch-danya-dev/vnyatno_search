import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "../api/session";
import { ResumeCard, type ResumeHit } from "../discovery/Discovery";
import { useRead, useSubmit } from "../interaction/model";
import type { Mode } from "../navigation/sections";
import type { OfferHit } from "../offer/model";
import { OfferCard } from "../offer/OfferPage";
import type { Entry } from "../portfolio/model";
import { Card, Pages } from "../portfolio/Views";
import { EmptyState } from "../ui/EmptyState";
import { Icon } from "../ui/Icon";
import { root, useFavorites } from "./store";

type Saved = { id: string; saved_at: string } & (
  | { kind: "external"; item: OfferHit | null }
  | { kind: "offer"; item: (OfferHit & { expires_at: string | null; can_apply: boolean }) | null }
  | { kind: "resume"; item: ResumeHit | null }
  | { kind: "portfolio_case"; item: Entry | null }
);
type Page = { as_of: string; items: Saved[]; total: number; page: number; size: number };
const categories = {
  work: { all: "Все", job: "Вакансии", project: "Проекты", portfolio_case: "Кейсы" },
  hire: { all: "Все", resume: "Специалисты", portfolio_case: "Кейсы" },
};
type Filters = { q: string; category: string; sort: "new" | "old" };
const initial: Filters = { q: "", category: "all", sort: "new" };
function restored(key: string, mode: Mode): Filters {
  try {
    const x = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      x &&
      typeof x.q === "string" &&
      x.q.length <= 160 &&
      Object.hasOwn(categories[mode], x.category) &&
      ["old", "new"].includes(x.sort)
    )
      return x;
  } catch {}
  return initial;
}
function SavedRemove({ id, mode }: { id: string; mode: Mode }) {
  const store = useFavorites(),
    submit = useSubmit();
  return (
    <div className="favorite-action">
      <button
        type="button"
        className="button outline favorite-mark"
        title="Убрать из избранного"
        aria-label="Убрать из избранного"
        aria-pressed={!submit.busy}
        disabled={!store || submit.busy}
        onClick={() =>
          void submit.run(async () => {
            await store?.remove(mode, id);
          })
        }
      >
        <Icon name="bookmark" />
      </button>
      {submit.error && <span role="alert">{submit.error}</span>}
    </div>
  );
}
function Row({ row, mode }: { row: Saved; mode: Mode }) {
  const remove = <SavedRemove id={row.id} mode={mode} />;
  if (!row.item)
    return (
      <article className="record-card saved-card">
        <p>Материал больше недоступен.</p>
        {remove}
      </article>
    );
  if (row.kind === "portfolio_case") return <Card row={row.item} mode={mode} control={remove} />;
  const path =
    (row.kind === "external" ? "/external/" : row.kind === "offer" ? "/offers/" : "/resumes/") +
    row.item.id;
  return (
    <article className="record-card saved-card">
      <Link className="discovery-item" state={{ favoriteMode: mode }} to={path}>
        {row.kind !== "resume" ? <OfferCard row={row.item} /> : <ResumeCard row={row.item} />}
      </Link>
      {remove}
      {row.kind === "offer" && row.item.can_apply && (
        <Link className="button outline" to={path + "/apply"}>
          Откликнуться
        </Link>
      )}
    </article>
  );
}
export function FavoritesList({ mode }: { mode: Mode }) {
  const account = useAccount()?.session.account_id;
  const key = "vnyatno:favorites:1:" + account + ":" + mode;
  return <Shelf key={key} mode={mode} storageKey={key} />;
}
function Shelf({ mode, storageKey }: { mode: Mode; storageKey: string }) {
  const [filters, set] = useState(() => restored(storageKey, mode)),
    [page, go] = useState(1),
    [text, settle] = useState(filters.q);
  const store = useFavorites();
  const update = (patch: Partial<Filters>) => {
    set((p) => ({ ...p, ...patch }));
    go(1);
  };
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(filters));
    } catch {}
  }, [storageKey, filters]);
  useEffect(() => {
    const t = window.setTimeout(() => settle(filters.q), 180);
    return () => clearTimeout(t);
  }, [filters.q]);
  const waiting = text !== filters.q;
  const query = new URLSearchParams({
    category: filters.category,
    sort: filters.sort,
    q: text.trim(),
    page: String(page),
  });
  const { data, error, refresh, request } = useRead<Page>(
    waiting ? null : root + mode + "?" + query,
  );
  useEffect(
    () =>
      store?.listen((m) => {
        if (m === mode) refresh();
      }),
    [store, mode, refresh],
  );
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  useEffect(() => {
    if (!data) return;
    const last = Math.max(1, Math.ceil(data.total / data.size));
    if (page > last) go(last);
    const expiries = data.items.flatMap((r) =>
      r.kind === "offer" && r.item?.expires_at ? [Date.parse(r.item.expires_at)] : [],
    );
    if (!expiries.length) return;
    const t = window.setTimeout(
      refresh,
      Math.min(2147483647, Math.max(1, Math.min(...expiries) - Date.parse(data.as_of) + 1)),
    );
    return () => clearTimeout(t);
  }, [data, page, refresh]);
  const constrained = Boolean(filters.q.trim() || filters.category !== "all");
  const empty = (
    <EmptyState
      title="Здесь будет то, к чему хочется вернуться."
      action={
        <Link className="button outline" to={mode === "work" ? "/work/feed" : "/hire/specialists"}>
          {mode === "work" ? "К предложениям" : "К специалистам"} <Icon name="arrow" />
        </Link>
      }
    >
      {null}
    </EmptyState>
  );
  return (
    <div className="discovery favorites">
      <div className="catalog-controls">
        <label className="search-field">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Поиск в избранном"
            placeholder="Поиск в избранном"
            maxLength={160}
            value={filters.q}
            onChange={(e) => update({ q: e.target.value })}
          />
        </label>
        <fieldset className="filter-tabs" aria-label="Тип материала">
          {Object.entries(categories[mode]).map(([category, label]) => (
            <button
              type="button"
              className="button filter-tab"
              key={category}
              aria-pressed={filters.category === category}
              onClick={() => update({ category })}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>
      <label className="record-field">
        <span>Сортировка</span>
        <select
          value={filters.sort}
          onChange={(e) => update({ sort: e.target.value === "old" ? "old" : "new" })}
        >
          <option value="new">Сначала новые</option>
          <option value="old">Сначала старые</option>
        </select>
      </label>
      {!request ? (
        <>
          <p>Откройте избранное через Telegram.</p>
          {empty}
        </>
      ) : error ? (
        <div role="alert">
          {error}{" "}
          <button type="button" className="button quiet" onClick={refresh}>
            Повторить
          </button>
        </div>
      ) : waiting || !data ? (
        <p role="status">{page > 1 ? "Загрузка страницы…" : "Загрузка избранного…"}</p>
      ) : data.total === 0 ? (
        constrained ? (
          <p role="status">По этим условиям ничего не найдено.</p>
        ) : (
          empty
        )
      ) : (
        <>
          <p role="status">Найдено: {data.total}</p>
          {data.items.map((row) => (
            <Row key={row.id} row={row} mode={mode} />
          ))}
          <Pages {...data} change={go} />
        </>
      )}
    </div>
  );
}
