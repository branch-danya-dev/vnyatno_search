import { ArrowLeft, ArrowUpRight, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useFavoriteMode } from "../favorites/store";
import { json, useRead, useSubmit } from "../interaction/model";
import type { Mode } from "../navigation/sections";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { BottomSheet } from "../ui/BottomSheet";
import { SearchInput } from "../ui/CatalogControls";
import { SegmentedControl, Stepper, Switch } from "../ui/Controls";
import { Button, Input, Textarea } from "../ui/FormControls";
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
        <Button type="button" aria-label="Назад" onClick={back}>
          <ArrowLeft />
        </Button>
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
          <Textarea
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
        <Button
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
        </Button>
      </form>
      {(op.error || source.error) && <p role="alert">{op.error || source.error}</p>}
    </main>
  );
}
export function CapacityPanel({ mode }: { mode: Mode }) {
  const r = useRead<Capacity>(root + "/capacity/" + mode),
    op = useSubmit(),
    [open, show] = useState(false),
    [slots, set] = useState("10"),
    [paused, pause] = useState(false);
  const c = r.data?.capacity;
  if (!c) return null;
  return (
    <>
      <Button
        type="button"
        className="comm-load"
        onClick={() => {
          set(String(c.slots));
          pause(c.paused);
          show(true);
        }}
      >
        <SlidersHorizontal size={17} />
        {c.used} из {c.slots} обращений в работе {c.paused ? "· Приём приостановлен" : ""}
      </Button>
      {open && (
        <BottomSheet title="Входящие обращения" close={() => show(false)}>
          <div className="comm-form">
            <p>
              {c.pending} ожидают · {c.active} активны · {c.overdue} просрочены
            </p>
            <p>
              Занято {c.used} из {c.slots}
            </p>
            <Stepper
              label="Одновременно в работе"
              value={slots}
              change={set}
              min={c.min_slots}
              max={c.max_slots}
            />
            <Switch label="Приостановить новые обращения" checked={paused} change={pause} />
            <Button
              type="button"
              className="comm-pill"
              disabled={
                op.busy ||
                !slots ||
                !Number.isInteger(Number(slots)) ||
                Number(slots) < c.min_slots ||
                Number(slots) > c.max_slots
              }
              onClick={() =>
                void op.run(async () => {
                  await r.request?.(
                    root + "/capacity/" + mode,
                    json("PUT", { slots: Number(slots), paused }),
                  );
                  r.refresh();
                  show(false);
                })
              }
            >
              Сохранить
            </Button>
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
      <SearchInput
        label="Поиск по чатам"
        placeholder="Участник, команда или предложение"
        value={q}
        maxLength={120}
        change={(v) => change("q", v)}
      />
      <SegmentedControl
        label="Состояние общения"
        options={{ all: "Все", requests: "Запросы", active: "Активные", closed: "Завершённые" }}
        value={bucket}
        change={(v) => change("bucket", v)}
      />
      {bucket === "requests" && (
        <SegmentedControl
          secondary
          label="Направление запросов"
          options={{ all: "Все запросы", in: "Входящие", out: "Исходящие" }}
          value={direction}
          change={(v) => change("direction", v)}
        />
      )}
      {r.error && (
        <p role="alert">
          {r.error}{" "}
          <Button type="button" onClick={r.refresh}>
            Повторить
          </Button>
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
          <Button
            type="button"
            disabled={page <= 1}
            onClick={() => change("page", String(page - 1))}
          >
            Назад
          </Button>
          <Button
            type="button"
            disabled={!r.data?.more}
            onClick={() => change("page", String(page + 1))}
          >
            Дальше
          </Button>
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
                <Input type="datetime-local" value={due} onChange={(e) => set(e.target.value)} />
              </label>
              <Button type="button" disabled={!due || op.busy} onClick={() => act("later")}>
                Предложить срок
              </Button>
            </details>
          )}
          {d.overdue && ((d.incoming && !d.offered) || (!d.incoming && d.offered && !d.agreed)) && (
            <Button type="button" onClick={() => act(d.incoming ? "resume" : "agree")}>
              {d.incoming ? "Предложить продолжить" : "Согласиться продолжить"}
            </Button>
          )}
        </>
      )}
      <WriteLink kind={d.kind} id={d.target} mode={d.mode} interaction={id} />
      {op.error && <p role="alert">{op.error}</p>}
    </section>
  );
}
