import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { read as discoveryContext } from "../discovery/filters";
import { useRead } from "../interaction/model";
import { BottomSheet } from "../ui/BottomSheet";
import { FilterChip, SearchBar } from "../ui/CatalogControls";
import { Button, Input, Select } from "../ui/FormControls";
import type { Page } from "./model";
import { Card, Pages } from "./Views";

const tabs = {
  personal: "Для тебя",
  all: "Все",
  ongoing: "В процессе",
  finished: "Завершённые",
};
export function Feed({ hire = false }: { hire?: boolean }) {
  const owner = useAccount()?.session.account_id,
    storage = "vnyatno:m8:" + owner + (hire ? ":hire" : ":work");
  const [params, setParams] = useSearchParams(),
    navigate = useNavigate(),
    [filters, open] = useState(false),
    initial = useRef(true);
  const current = params.toString();
  useEffect(() => {
    try {
      if (initial.current) {
        initial.current = false;
        const remembered = sessionStorage.getItem(storage);
        if (
          remembered &&
          new URLSearchParams(remembered).get("tab") !== "mine" &&
          !params.has("tab") &&
          !params.has("q") &&
          (!current || current === "view=cases")
        ) {
          setParams(new URLSearchParams(remembered), { replace: true });
          return;
        }
      }
      sessionStorage.setItem(storage, current);
    } catch {}
  }, [storage, current, params, setParams]);
  const selected = params.get("tab") || (hire ? "all" : "personal"),
    tab = hire ? "all" : Object.hasOwn(tabs, selected) ? selected : "all";
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "tab") {
      next.delete("state");
      next.delete("source");
    }
    setParams(next, { replace: true });
  }
  const q = new URLSearchParams(params);
  q.delete("tab");
  q.delete("view");
  if (tab === "ongoing" || tab === "finished") q.set("state", tab);
  if (tab !== "personal") q.delete("source");
  const { data: sources } = useRead<{ resumes: { id: string; title: string }[] }>(
    tab === "personal" ? "/api/v1/discovery/sources" : null,
  );
  const preferred =
    params.get("source") ??
    discoveryContext("vnyatno:discovery:1:" + (owner ?? "browser") + ":offers", "offers").source;
  const source =
    tab === "personal" && preferred !== "all"
      ? (sources?.resumes.find((r) => r.id === preferred)?.id ?? sources?.resumes[0]?.id)
      : undefined;
  if (source) q.set("source", source);
  else q.delete("source");
  const { data, error, refresh, request } = useRead<Page>("/api/v1/discovery/cases" + "?" + q);
  const [draft, setDraft] = useState<URLSearchParams>(new URLSearchParams());
  function field(key: string, value: string) {
    setDraft((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }
  const keys = ["direction", "skill", "since", "until", "state", "visual", "sort"];
  if (!hire && selected === "mine") return <Navigate replace to="/work/profile?cases=1" />;

  return (
    <div className="discovery">
      <div className="catalog-controls">
        <SearchBar
          label="Поиск по кейсам"
          placeholder="Кейс, компетенция или автор"
          value={params.get("q") || ""}
          change={(q) => change("q", q)}
          open={() => {
            setDraft(new URLSearchParams(params));
            open(true);
          }}
          expanded={filters}
          filtered={keys.some((k) => params.has(k))}
        />
        <fieldset className="filter-tabs" aria-label="Категории кейсов">
          {hire ? (
            <>
              <Button
                className="button filter-tab"
                type="button"
                onClick={() => navigate("/hire/specialists")}
              >
                Резюме
              </Button>
              <Button
                type="button"
                className="button filter-tab"
                aria-pressed="true"
                onClick={() => change("tab", "all")}
              >
                Кейсы
              </Button>
            </>
          ) : (
            Object.entries(tabs).map(([v, n]) => (
              <FilterChip key={v} active={tab === v} choose={() => change("tab", v)}>
                {n}
              </FilterChip>
            ))
          )}
        </fieldset>
      </div>
      {filters && (
        <BottomSheet title="Фильтры кейсов" close={() => open(false)}>
          <form
            className="sheet-form"
            onSubmit={(event) => {
              event.preventDefault();
              const next = new URLSearchParams(params);
              next.delete("page");
              for (const key of keys) {
                const value = draft.get(key);
                if (value) next.set(key, value);
                else next.delete(key);
              }
              setParams(next, { replace: true });
              open(false);
            }}
          >
            <div className="sheet-scroll discovery-filter-grid">
              {[
                ["direction", "Направление"],
                ["skill", "Компетенция"],
                ["since", "Дата публикации с"],
                ["until", "Дата публикации по"],
              ].map(([k, n]) => (
                <label key={k} className="record-field">
                  {n}
                  <Input
                    type={["since", "until"].includes(k) ? "date" : "text"}
                    value={draft.get(k) || ""}
                    onChange={(e) => field(k, e.target.value)}
                  />
                </label>
              ))}
              {tab !== "ongoing" && tab !== "finished" && (
                <label className="record-field">
                  Состояние работы
                  <Select
                    value={draft.get("state") || ""}
                    onChange={(e) => field("state", e.target.value)}
                  >
                    <option value="">Любое</option>
                    <option value="ongoing">В процессе</option>
                    <option value="finished">Завершено</option>
                  </Select>
                </label>
              )}
              <label className="record-field">
                Материалы
                <Select
                  value={draft.get("visual") || ""}
                  onChange={(e) => field("visual", e.target.value)}
                >
                  <option value="">Любые</option>
                  <option value="true">С визуальными материалами</option>
                  <option value="false">Только текст и показатели</option>
                </Select>
              </label>
              <label className="record-field">
                Сортировка
                <Select
                  value={draft.get("sort") || "relevance"}
                  onChange={(e) => field("sort", e.target.value)}
                >
                  <option value="relevance">По релевантности</option>
                  <option value="new">Сначала новые</option>
                </Select>
              </label>
            </div>
            <div className="record-actions">
              <Button
                className="button outline"
                type="button"
                onClick={() => setDraft(new URLSearchParams())}
              >
                Сбросить фильтры
              </Button>
              <Button type="submit" className="button primary">
                Применить
              </Button>
            </div>
          </form>
        </BottomSheet>
      )}
      {tab === "personal" && !!sources?.resumes.length && (
        <label className="record-field">
          Подборка по резюме
          <Select
            aria-label="Подборка кейсов по резюме"
            value={source || "all"}
            onChange={(e) => change("source", e.target.value)}
          >
            <option value="all">Общий каталог</option>
            {sources.resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || "Резюме без названия"}
              </option>
            ))}
          </Select>
        </label>
      )}
      {error ? (
        <p role="alert">
          {error}{" "}
          <Button type="button" onClick={refresh}>
            Повторить
          </Button>
        </p>
      ) : data ? (
        <>
          {data.total ? (
            <p className="catalog-count">Найдено: {data.total}</p>
          ) : (
            <p>По этим условиям пока нет работ.</p>
          )}
          {data.items.map((r) => (
            <Card row={r} mode={hire ? "hire" : "work"} key={r.id} />
          ))}
          <Pages {...data} change={(n) => change("page", String(n))} />
        </>
      ) : (
        <p>
          {request
            ? "Загрузка кейсов…"
            : "Откройте приложение через Telegram, чтобы посмотреть кейсы."}
        </p>
      )}
    </div>
  );
}
