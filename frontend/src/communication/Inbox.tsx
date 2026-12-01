import { ArrowLeft, ArrowUpRight, Search, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useFavoriteMode } from "../favorites/store";
import { json, useRead, useSubmit } from "../interaction/model";
import type { Mode } from "../navigation/sections";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { BottomSheet } from "../ui/BottomSheet";
import {
  type Capacity,
  type Index,
  labels,
  localDate,
  type Origin,
  origins,
  root,
  type Source,
  usePolling,
} from "./model";
import "./communication.css";

export function WriteLink({
  kind,
  id,
  mode,
  interaction,
}: {
  kind: Origin;
  id: string;
  mode?: Mode;
  interaction?: string;
}) {
  const last = useFavoriteMode(),
    current = mode || last;
  const r = useRead<Source>(root + "/source/" + kind + "/" + id);
  if (!r.data || r.data.own) return null;
  return (
    <Link
      className="comm-write"
      to={`/chats/new/${kind}/${id}?mode=${current}${interaction ? "&interaction=" + interaction : ""}`}
    >
      Написать <ArrowUpRight size={16} />
    </Link>
  );
}
export function Start() {
  const { kind, target } = useParams(),
    [params] = useSearchParams(),
    mode = params.get("mode") === "hire" ? "hire" : "work",
    nav = useNavigate();
  const source = useRead<Source>(root + "/source/" + kind + "/" + target),
    c = useRead<Capacity>(mode === "hire" ? root + "/capacity/hire" : null),
    op = useSubmit();
  const [value, set] = useState(""),
    [key, renew] = useState(() => crypto.randomUUID());
  const back = () =>
    window.history.state?.idx > 0 ? nav(-1) : nav("/" + mode + "/chats", { replace: true });
  useTelegramBack(back, 3, true);
  return (
    <main className="comm-screen">
      <header className="comm-bar">
        <button type="button" aria-label="Назад" onClick={back}>
          <ArrowLeft />
        </button>
        <h1>Запрос на общение</h1>
      </header>
      {source.data && (
        <section className="comm-context">
          <small>{origins[source.data.kind]}</small>
          <h2>{source.data.title}</h2>
          <p>{source.data.summary}</p>
        </section>
      )}
      {mode === "hire" && (
        <p>
          {c.data?.team ? "От команды · " + c.data.team.name : "Выберите команду в разделе найма"}
        </p>
      )}
      <form
        className="comm-form"
        onSubmit={(e) => {
          e.preventDefault();
          void op.run(async () => {
            if (!source.request) return;
            const r = await source.request(
              root + "/rooms",
              json("POST", {
                kind,
                target,
                mode,
                text: value,
                key,
                interaction: params.get("interaction"),
              }),
            );
            nav("/chats/" + r.id, { replace: true, state: { mode } });
          });
        }}
      >
        <label>
          Первое сообщение
          <textarea
            value={value}
            maxLength={4000}
            onChange={(e) => {
              set(e.target.value);
              renew(crypto.randomUUID());
            }}
            required
          />
        </label>
        <p>Получатель увидит сообщение и решит, начинать ли переписку.</p>
        <button
          type="submit"
          className="comm-pill"
          disabled={
            op.busy ||
            !value.trim() ||
            !source.data ||
            source.data.own ||
            (mode === "hire" && !c.data?.team)
          }
        >
          Отправить запрос
        </button>
      </form>
      {(op.error || source.error) && <p role="alert">{op.error || source.error}</p>}
    </main>
  );
}
export function CapacityPanel({ mode }: { mode: Mode }) {
  const r = useRead<Capacity>(root + "/capacity/" + mode),
    op = useSubmit(),
    [open, show] = useState(false),
    [slots, set] = useState(10),
    [paused, pause] = useState(false);
  const c = r.data?.capacity;
  if (!c) return null;
  return (
    <>
      <button
        type="button"
        className="comm-load"
        onClick={() => {
          set(c.slots);
          pause(c.paused);
          show(true);
        }}
      >
        <SlidersHorizontal size={17} />
        {c.used} из {c.slots} обращений в работе {c.paused ? "· Приём приостановлен" : ""}
      </button>
      {open && (
        <BottomSheet title="Входящие обращения" close={() => show(false)}>
          <div className="comm-form">
            <p>
              {c.pending} ожидают · {c.active} активны · {c.overdue} просрочены
            </p>
            <label>
              Одновременно в работе
              <input
                type="number"
                min={c.min_slots}
                max={c.max_slots}
                value={slots}
                onChange={(e) => set(Number(e.target.value))}
              />
            </label>
            <label>
              <input type="checkbox" checked={paused} onChange={(e) => pause(e.target.checked)} />{" "}
              Приостановить новые обращения
            </label>
            <button
              type="button"
              className="comm-pill"
              disabled={op.busy}
              onClick={() =>
                void op.run(async () => {
                  await r.request?.(root + "/capacity/" + mode, json("PUT", { slots, paused }));
                  r.refresh();
                  show(false);
                })
              }
            >
              Сохранить
            </button>
            <Link
              to={"/" + mode + "/chats?bucket=requests&direction=in"}
              onClick={() => show(false)}
            >
              К ожидающим обращениям
            </Link>
            {op.error && <p role="alert">{op.error}</p>}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
export function Inbox({ mode }: { mode: Mode }) {
  const [p, set] = useSearchParams();
  const bucket = p.get("bucket") || "all",
    direction = p.get("direction") || "all",
    q = p.get("q") || "",
    page = Number(p.get("page") || 1);
  const r = useRead<Index>(
    root + "/rooms?" + new URLSearchParams({ mode, bucket, direction, q, page: String(page) }),
    true,
  );
  usePolling(r.refresh);
  function change(k: string, v: string) {
    const n = new URLSearchParams(p);
    n.set(k, v);
    if (k !== "page") n.delete("page");
    if (k === "bucket") n.delete("direction");
    set(n, { replace: true });
  }
  return (
    <div className="comm-index">
      <CapacityPanel mode={mode} />
      <label className="comm-search">
        <Search size={16} />
        <input
          aria-label="Поиск по чатам"
          placeholder="Участник, команда или предложение"
          value={q}
          maxLength={120}
          onChange={(e) => change("q", e.target.value)}
        />
      </label>
      <div className="comm-tabs">
        {Object.entries({
          all: "Все",
          requests: "Запросы",
          active: "Активные",
          closed: "Завершённые",
        }).map(([v, n]) => (
          <button
            type="button"
            key={v}
            aria-pressed={bucket === v}
            onClick={() => change("bucket", v)}
          >
            {n}
          </button>
        ))}
      </div>
      {bucket === "requests" && (
        <select
          aria-label="Направление запросов"
          value={direction}
          onChange={(e) => change("direction", e.target.value)}
        >
          <option value="all">Все запросы</option>
          <option value="in">Входящие</option>
          <option value="out">Исходящие</option>
        </select>
      )}
      {r.error && (
        <p role="alert">
          {r.error}{" "}
          <button type="button" onClick={r.refresh}>
            Повторить
          </button>
        </p>
      )}
      {r.data?.items.map((i) => (
        <Link
          className="comm-row"
          key={i.id}
          to={i.formal ? "/interactions/" + i.interaction : "/chats/" + i.id}
          state={{ mode }}
        >
          <div>
            <strong>{i.peer}</strong>
            <time>{localDate(i.updated)}</time>
          </div>
          <b>{i.title}</b>
          <p>{i.last_message || labels[i.state]}</p>
          <small>
            {i.state === "pending" && new Date(i.due) <= new Date()
              ? i.incoming
                ? "Ожидает вашего ответа"
                : "Ответ не получен"
              : labels[i.state]}
            {!i.formal && i.formal_pending && " · Связанное обращение ожидает решения"}
            {!i.formal && i.formal_active && " · Связанное обращение в работе"}
            {i.unread > 0 && " · Новых: " + i.unread}
          </small>
        </Link>
      ))}
      {r.data?.items.length === 0 && (
        <p className="comm-empty">{q ? "Ничего не найдено" : "Здесь пока нет обращений"}</p>
      )}
      {(page > 1 || r.data?.more) && (
        <div className="comm-tabs">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => change("page", String(page - 1))}
          >
            Назад
          </button>
          <button
            type="button"
            disabled={!r.data?.more}
            onClick={() => change("page", String(page + 1))}
          >
            Дальше
          </button>
        </div>
      )}
    </div>
  );
}
export function Formal({ id }: { id: string }) {
  const r = useRead<{
      due: string;
      pending: boolean;
      extended: boolean;
      overdue: boolean;
      incoming: boolean;
      agreed: boolean;
      offered: boolean;
      kind: Origin;
      target: string;
      mode: Mode;
    }>(root + "/interactions/" + id),
    [due, set] = useState(""),
    op = useSubmit(),
    d = r.data;
  if (!d) return null;
  const act = (action: string) =>
    void op.run(async () => {
      await r.request?.(
        root + "/interactions/" + id,
        json("POST", {
          action,
          due: action === "later" && due ? new Date(due).toISOString() : null,
        }),
      );
      r.refresh();
    });
  return (
    <section className="comm-context">
      {d.pending && (
        <>
          <p>
            {d.overdue ? "Ответ не получен" : "Рассмотрение до"} · {localDate(d.due)}
          </p>
          {d.incoming && !d.extended && !d.overdue && (
            <details>
              <summary>Ответить позже</summary>
              <label>
                Новый срок
                <input type="datetime-local" value={due} onChange={(e) => set(e.target.value)} />
              </label>
              <button type="button" disabled={!due || op.busy} onClick={() => act("later")}>
                Предложить срок
              </button>
            </details>
          )}
          {d.overdue && ((d.incoming && !d.offered) || (!d.incoming && d.offered && !d.agreed)) && (
            <button type="button" onClick={() => act(d.incoming ? "resume" : "agree")}>
              {d.incoming ? "Предложить продолжить" : "Согласиться продолжить"}
            </button>
          )}
        </>
      )}
      <WriteLink kind={d.kind} id={d.target} mode={d.mode} interaction={id} />
      {op.error && <p role="alert">{op.error}</p>}
    </section>
  );
}
