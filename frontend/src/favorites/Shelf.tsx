import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "../api/session";
import { ResumeCard, type ResumeHit } from "../discovery/Discovery";
import { useRead, useSubmit } from "../interaction/model";
import type { Mode } from "../navigation/sections";
import type { OfferHit } from "../offer/model";
import { VacancyCard } from "../offer/VacancyCard";
import type { Entry } from "../portfolio/model";
import { Card, Pages } from "../portfolio/Views";
import { Pager, SwipeCard } from "../profile/CollectionControls";
import { EmptyState } from "../ui/EmptyState";
import { Button, Input, Select } from "../ui/FormControls";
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
function SavedRemove({
  id,
  mode,
  removed,
}: {
  id: string;
  mode: Mode;
  removed: (id: string) => void;
}) {
  const store = useFavorites(),
    submit = useSubmit();
  return (
    <div className="favorite-action">
      <Button
        type="button"
        className="button outline favorite-mark"
        title="Убрать из избранного"
        aria-label="Убрать из избранного"
        aria-pressed={!submit.busy}
        disabled={!store || submit.busy}
        onClick={() =>
          void submit.run(async () => {
            await store?.remove(mode, id);
            removed(id);
          })
        }
      >
        <Icon name="bookmark" />
      </Button>
      {submit.error && <span role="alert">{submit.error}</span>}
    </div>
  );
}
function Row({ row, mode, removed }: { row: Saved; mode: Mode; removed: (id: string) => void }) {
  const remove = <SavedRemove id={row.id} mode={mode} removed={removed} />;
  if (!row.item)
    return (
      <article className="record-card saved-card">
        <p>Материал больше недоступен.</p>
        {remove}
      </article>
    );
  if (row.kind === "portfolio_case") return <Card row={row.item} mode={mode} control={remove} />;
  if (row.kind === "offer" || row.kind === "external") {
    const path = (row.kind === "external" ? "/external/" : "/offers/") + row.item.id;
    return <VacancyCard row={row.item} to={path} mode={mode} control={remove} />;
  }
  return (
    <article className="record-card saved-card">
      <Link
        className="discovery-item"
        state={{ favoriteMode: mode }}
        to={"/resumes/" + row.item.id}
      >
        <ResumeCard row={row.item} />
      </Link>
      {remove}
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
    [page, go] = useState(() =>
      Math.max(1, Number(sessionStorage.getItem(storageKey + ":page")) || 1),
    ),
    [deck, showDeck] = useState(() => sessionStorage.getItem(storageKey + ":view") === "cards"),
    [pos, select] = useState(() => sessionStorage.getItem(storageKey + ":anchor") || ""),
    [removed, rememberRemoved] = useState(""),
    [text, settle] = useState(filters.q);
  const store = useFavorites(),
    undo = useSubmit();
  useEffect(() => {
    sessionStorage.setItem(storageKey + ":page", String(page));
    sessionStorage.setItem(storageKey + ":view", deck ? "cards" : "list");
    sessionStorage.setItem(storageKey + ":anchor", pos);
  }, [storageKey, page, deck, pos]);
  useEffect(() => {
    if (!removed) return;
    const t = window.setTimeout(() => rememberRemoved(""), 26000);
    return () => clearTimeout(t);
  }, [removed]);
  const update = (patch: Partial<Filters>) => {
    set((p) => ({ ...p, ...patch }));
    go(1);
    select("");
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
  const current = Math.max(0, data?.items.findIndex((i) => i.id === pos) ?? 0);
  function move(delta: number) {
    if (!data) return;
    const next = current + delta;
    if (data.items[next]) select(data.items[next].id);
    else if (next >= data.items.length && page * data.size < data.total) {
      go(page + 1);
      select("");
    } else if (next < 0 && page > 1) {
      go(page - 1);
      select("@last");
    }
  }
  useEffect(() => {
    if (pos === "@last" && data?.items.length) select(data.items[data.items.length - 1].id);
  }, [pos, data]);
  const screen = useRef<HTMLDivElement>(null);
  const restore = useRef(true);
  useLayoutEffect(() => {
    if (!data || !restore.current) return;
    restore.current = false;
    const scroller = screen.current?.closest(".scroll-area");
    if (scroller && !deck)
      scroller.scrollTop = Number(sessionStorage.getItem(storageKey + ":scroll")) || 0;
  }, [data, deck, storageKey]);
  const full = deck && Boolean(data?.total);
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
    <div
      ref={screen}
      className={"discovery favorites" + (full ? " saved-reading" : "")}
      onClickCapture={(e) => {
        if (e.target instanceof Element && e.target.closest("a")) {
          sessionStorage.setItem(
            storageKey + ":scroll",
            String(screen.current?.closest(".scroll-area")?.scrollTop || 0),
          );
        }
      }}
    >
      {removed && (
        <div role="status">
          Убрано из сохранённого{" "}
          <Button
            type="button"
            disabled={undo.busy}
            onClick={() =>
              void undo.run(async () => {
                await store?.undo(mode, removed);
                if (deck) select(removed);
                rememberRemoved("");
              })
            }
          >
            Отменить
          </Button>
          {undo.error}
        </div>
      )}
      <div className="catalog-controls">
        <label className="search-field">
          <Icon name="search" />
          <Input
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
            <Button
              type="button"
              className="button filter-tab"
              key={category}
              aria-pressed={filters.category === category}
              onClick={() => update({ category })}
            >
              {label}
            </Button>
          ))}
        </fieldset>
      </div>
      <label className="record-field">
        <span>Сортировка</span>
        <Select
          value={filters.sort}
          onChange={(e) => update({ sort: e.target.value === "old" ? "old" : "new" })}
        >
          <option value="new">Сначала новые</option>
          <option value="old">Сначала старые</option>
        </Select>
      </label>
      {!request ? (
        <>
          <p>Откройте избранное через Telegram.</p>
          {empty}
        </>
      ) : error ? (
        <div role="alert">
          {error}{" "}
          <Button type="button" className="button quiet" onClick={refresh}>
            Повторить
          </Button>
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
          <Button type="button" className="button quiet" onClick={() => showDeck(!deck)}>
            {deck ? "Компактный список" : "Полноэкранные карточки"}
          </Button>
          {deck && data.items[current] ? (
            <div className="saved-deck">
              <SwipeCard
                label="Сохранённые карточки"
                ids={[
                  ...(page > 1 ? ["previous-page"] : []),
                  ...data.items.map((r) => r.id),
                  ...(page * data.size < data.total ? ["next-page"] : []),
                ]}
                index={current + Number(page > 1)}
                choose={(n) => move(n - current - Number(page > 1))}
                render={(n) => {
                  const row = data.items[n - Number(page > 1)];
                  return row ? (
                    <Row row={row} mode={mode} removed={rememberRemoved} />
                  ) : (
                    <p role="status">Загрузка страницы…</p>
                  );
                }}
              />
              <Pager index={(page - 1) * data.size + current} total={data.total} move={move} />
            </div>
          ) : (
            data.items.map((row) => (
              <Row key={row.id} row={row} mode={mode} removed={rememberRemoved} />
            ))
          )}
          {!deck && <Pages {...data} change={go} />}
        </>
      )}
    </div>
  );
}
