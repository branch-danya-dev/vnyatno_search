import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { read as discoveryContext } from "../discovery/filters";
import { useRead, useSubmit } from "../interaction/model";
import { Icon } from "../ui/Icon";
import { ownPath, type Page } from "./model";
import { Card, Pages } from "./Views";

const tabs = {
  personal: "Для тебя",
  all: "Все",
  ongoing: "В процессе",
  finished: "Завершённые",
  mine: "Мои",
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
  const { data, error, refresh, request } = useRead<Page>(
    (tab === "mine" ? ownPath : "/api/v1/discovery/cases") + "?" + q,
  );
  const submit = useSubmit();
  return (
    <div className="discovery">
      <div className="catalog-controls">
        <div className="search-row">
          <label className="search-field">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Поиск по кейсам"
              placeholder="Кейс, компетенция или автор"
              maxLength={160}
              value={params.get("q") || ""}
              onChange={(e) => change("q", e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button outline filter"
            aria-label="Расширенные фильтры"
            aria-expanded={filters}
            onClick={() => open(!filters)}
          >
            <Icon name="filter" />
          </button>
        </div>
        <fieldset className="filter-tabs" aria-label="Категории кейсов">
          {hire ? (
            <>
              <button
                className="button filter-tab"
                type="button"
                onClick={() => navigate("/hire/specialists")}
              >
                Резюме
              </button>
              <button
                type="button"
                className="button filter-tab"
                aria-pressed="true"
                onClick={() => change("tab", "all")}
              >
                Кейсы
              </button>
            </>
          ) : (
            Object.entries(tabs).map(([v, n]) => (
              <button
                type="button"
                className="button filter-tab"
                aria-pressed={tab === v}
                onClick={() => change("tab", v)}
                key={v}
              >
                {n}
              </button>
            ))
          )}
        </fieldset>
      </div>
      {filters && (
        <fieldset className="record-editor">
          <legend>Фильтры кейсов</legend>
          {[
            ["direction", "Направление"],
            ["skill", "Компетенция"],
            ["since", "Дата публикации с"],
            ["until", "Дата публикации по"],
          ].map(([k, n]) => (
            <label key={k} className="record-field">
              {n}
              <input
                type={["since", "until"].includes(k) ? "date" : "text"}
                value={params.get(k) || ""}
                onChange={(e) => change(k, e.target.value)}
              />
            </label>
          ))}
          {tab !== "ongoing" && tab !== "finished" && (
            <label className="record-field">
              Состояние работы
              <select
                value={params.get("state") || ""}
                onChange={(e) => change("state", e.target.value)}
              >
                <option value="">Любое</option>
                <option value="ongoing">В процессе</option>
                <option value="finished">Завершено</option>
              </select>
            </label>
          )}
          <label className="record-field">
            Материалы
            <select
              value={params.get("visual") || ""}
              onChange={(e) => change("visual", e.target.value)}
            >
              <option value="">Любые</option>
              <option value="true">С визуальными материалами</option>
              <option value="false">Только текст и показатели</option>
            </select>
          </label>
          <label className="record-field">
            Сортировка
            <select
              value={params.get("sort") || "relevance"}
              onChange={(e) => change("sort", e.target.value)}
            >
              <option value="relevance">По релевантности</option>
              <option value="new">Сначала новые</option>
            </select>
          </label>
          <button
            className="button quiet"
            type="button"
            onClick={() => {
              const next = new URLSearchParams();
              if (hire) next.set("view", "cases");
              next.set("tab", tab);
              setParams(next, { replace: true });
            }}
          >
            Сбросить фильтры
          </button>
        </fieldset>
      )}
      {tab === "personal" && !!sources?.resumes.length && (
        <label className="record-field">
          Подборка по резюме
          <select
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
          </select>
        </label>
      )}
      {!hire && request && (
        <button
          type="button"
          className="button primary"
          disabled={submit.busy}
          onClick={() =>
            void submit.run(async () => {
              const row = await request(ownPath, { method: "POST" });
              navigate("/portfolio/" + row.id + "/edit");
            })
          }
        >
          Создать публикацию
        </button>
      )}
      {submit.error && <p role="alert">{submit.error}</p>}
      {error ? (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={refresh}>
            Повторить
          </button>
        </p>
      ) : data ? (
        <>
          <p>Найдено: {data.total}</p>
          {!data.total && (
            <p>
              {tab === "mine"
                ? "У вас пока нет подходящих кейсов."
                : "По этим условиям пока нет работ."}
            </p>
          )}
          {data.items.map((r) => (
            <Card row={r} mode={hire ? "hire" : "work"} mine={tab === "mine"} key={r.id} />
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
