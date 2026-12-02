import { ArrowLeft, ArrowUp, MoreHorizontal, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { problem, usePrivateRequest } from "../api/private";
import { json, useRead, useSubmit } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, Input, Select, Textarea } from "../ui/FormControls";
import {
  type Batch,
  labels,
  localDate,
  type Msg,
  origins,
  type Room,
  root,
  usePolling,
} from "./model";

function useMessages(id: string) {
  const request = usePrivateRequest(),
    url = root + "/rooms/" + id + "/messages";
  const [rows, set] = useState<Msg[]>([]),
    [more, older] = useState(false),
    [error, fail] = useState(""),
    [tick, retry] = useState(0);
  const last = useRef(0),
    oldest = useRef(0),
    acknowledged = useRef(0),
    loading = useRef(false);
  const refresh = useCallback(() => retry((x) => x + 1), []);
  usePolling(refresh);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Each poll resumes at the last delivered message.
  useEffect(() => {
    if (!request) return;
    const ctrl = new AbortController();
    async function run() {
      if (!request) return;
      try {
        let cursor = last.current;
        do {
          const data: Batch = await request(url + (cursor ? "?after=" + cursor : ""), {
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return;
          if (!cursor) {
            older(data.more);
            oldest.current = data.items[0]?.id || 0;
          }
          const next = data.items.at(-1)?.id || cursor;
          if (data.items.length) {
            set((prev) =>
              [...new Map([...prev, ...data.items].map((x) => [x.id, x])).values()].sort(
                (a, b) => a.id - b.id,
              ),
            );
            last.current = next;
          }
          if (!cursor || !data.more || next === cursor) break;
          cursor = next;
        } while (!ctrl.signal.aborted);
        if (last.current > acknowledged.current && !document.hidden) {
          const through = last.current;
          await request(root + "/rooms/" + id + "/read", json("POST", { through }));
          acknowledged.current = Math.max(acknowledged.current, through);
        }
        if (!ctrl.signal.aborted) fail("");
      } catch (e) {
        if (!ctrl.signal.aborted) fail(problem(e));
      }
    }
    void run();
    return () => ctrl.abort();
  }, [id, request, url, tick]);
  const previous = async () => {
    if (!request || loading.current) return;
    loading.current = true;
    try {
      const d: Batch = await request(url + "?before=" + oldest.current);
      oldest.current = d.items[0]?.id || oldest.current;
      older(d.more);
      set((prev) => [...d.items, ...prev]);
      fail("");
    } catch (e) {
      fail(problem(e));
    } finally {
      loading.current = false;
    }
  };
  return { rows, more, previous, error, refresh };
}
export function Dialog() {
  const { rid } = useParams();
  return rid ? <Thread key={rid} id={rid} /> : null;
}
function Thread({ id }: { id: string }) {
  const url = root + "/rooms/" + id,
    r = useRead<Room>(url, true),
    events = useMessages(id),
    op = useSubmit(),
    nav = useNavigate(),
    loc = useLocation();
  usePolling(r.refresh);
  const [draft, setDraft] = useState(() => ({ text: "", key: crypto.randomUUID() }));
  const [panel, sheet] = useState(""),
    [text, write] = useState(""),
    [due, date] = useState(""),
    [title, name] = useState(""),
    [who, assign] = useState("me"),
    [step, pick] = useState("");
  const d = r.data,
    scroll = useRef<HTMLDivElement>(null),
    pinned = useRef(true),
    initialRead = useRef<number | null>(null);
  if (d && initialRead.current === null) initialRead.current = d.last_read;
  const last = events.rows.at(-1)?.id;
  const throughOnEntry = initialRead.current;
  const unread =
    throughOnEntry === null
      ? undefined
      : events.rows.find((m) => !m.mine && m.kind === "message" && m.id > throughOnEntry)?.id;
  useEffect(() => {
    if (last && pinned.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [last]);
  const back = () => {
    if (window.history.state?.idx > 0) nav(-1);
    else nav("/" + (d?.mode || loc.state?.mode || "work") + "/chats", { replace: true });
  };
  useTelegramBack(back, 3, true);
  function open(which: string) {
    sheet(which);
    write("");
    date("");
    name("");
    assign("me");
  }
  function sync() {
    r.refresh();
    events.refresh();
  }
  function act(action: string, extra: Record<string, unknown> = {}) {
    void op.run(async () => {
      if (!r.request) return;
      await r.request(url + "/actions", json("POST", { action, ...extra }));
      sheet("");
      sync();
    });
  }
  const agreement = (action: string, aid?: string, revision?: number) =>
    void op.run(async () => {
      if (!r.request) return;
      const time = due ? new Date(due).toISOString() : undefined;
      await r.request(
        url + "/agreements" + (aid ? "/" + aid : ""),
        json(
          "POST",
          aid
            ? { action, revision, due: time }
            : { title, description: text, responsible: who, due: time },
        ),
      );
      if (action === "propose" || action === "reschedule") sheet("");
      sync();
    });
  const incoming = d?.incoming,
    pending = d?.state === "pending",
    active = d?.state === "active",
    selected = d?.agreements.find((a) => a.id === step);
  const names: Record<string, string> = {
    menu: "Управление общением",
    answer: "Разовый ответ",
    later: "Новый срок рассмотрения",
    report: "Жалоба на общение",
    block: "Заблокировать собеседника",
    agreement: "Следующий шаг",
    reschedule: "Изменить срок",
  };
  return (
    <main className="comm-screen comm-thread">
      <header className="comm-bar">
        <Button type="button" aria-label="Назад" onClick={back}>
          <ArrowLeft />
        </Button>
        <div>
          <h1>{d?.peer.team || d?.peer.name || "Переписка"}</h1>
          {d?.peer.team && <small>{d.peer.name}</small>}
        </div>
        <Button type="button" aria-label="Меню чата" onClick={() => open("menu")}>
          <MoreHorizontal />
        </Button>
      </header>
      {d && (
        <section className="comm-context">
          <small>{origins[d.context.kind]}</small>
          {d.context.path ? (
            <Link to={d.context.path}>{d.context.title} ↗</Link>
          ) : (
            <b>{d.context.title}</b>
          )}
          {d.context.summary && <span>{d.context.summary}</span>}
          {d.interaction && <Link to={"/interactions/" + d.interaction}>Связанное обращение</Link>}
        </section>
      )}
      <div
        className="comm-history"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
        }}
      >
        {events.more && (
          <Button type="button" onClick={() => void events.previous()}>
            Ранее
          </Button>
        )}
        {events.rows.map((m, i) => {
          const prev = events.rows[i - 1];
          const day = new Date(m.created).toLocaleDateString("ru-RU", {
            day: "numeric",
            month: "long",
            year: "numeric",
          });
          return (
            <div key={m.id}>
              {(!prev ||
                new Date(prev.created).toDateString() !== new Date(m.created).toDateString()) && (
                <p className="comm-day">{day}</p>
              )}
              {m.id === unread && <p className="comm-day">Новые сообщения</p>}
              {m.kind === "message" ? (
                <article className={m.mine ? "comm-msg mine" : "comm-msg"}>
                  <p>{m.body}</p>
                  <time>
                    {new Date(m.created).toLocaleTimeString("ru-RU", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </article>
              ) : (
                <p className="comm-system">
                  {labels[m.kind] || m.kind} · {localDate(m.created)}
                </p>
              )}
            </div>
          );
        })}
        {d?.agreements.map((a) => (
          <section className="comm-step" key={a.id}>
            <small>
              Договорённость ·{" "}
              {a.overdue && a.state === "confirmed" ? "Просрочена" : labels[a.state]}
            </small>
            <h2>{a.title}</h2>
            <p>{a.description}</p>
            <p>
              {a.responsible ? "Вы" : "Собеседник"} · {localDate(a.due)}
            </p>
            {a.change_due && <p>Предложенный срок · {localDate(a.change_due)}</p>}
            {active && ["confirmed", "proposed"].includes(a.state) && (
              <div className="comm-actions">
                {((a.state === "proposed" && !a.mine && !a.change_due) ||
                  (a.change_due && !a.proposed_change)) && (
                  <Button type="button" onClick={() => agreement("confirm", a.id, a.revision)}>
                    Подтвердить
                  </Button>
                )}
                {a.state === "confirmed" && a.responsible && (
                  <Button type="button" onClick={() => agreement("done", a.id, a.revision)}>
                    Выполнено
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => {
                    pick(a.id);
                    open("reschedule");
                  }}
                >
                  Предложить срок
                </Button>
                <Button type="button" onClick={() => agreement("cancel", a.id, a.revision)}>
                  Отменить
                </Button>
              </div>
            )}
          </section>
        ))}
        {d && !active && (
          <section className="comm-state">
            <strong>
              {d.overdue && pending
                ? incoming
                  ? "Ожидает вашего решения"
                  : "Ответ не получен"
                : labels[d.state]}
            </strong>
            {(pending || d.state === "reconfirm") && <p>Срок рассмотрения · {localDate(d.due)}</p>}
            <div className="comm-actions">
              {incoming && pending && (
                <>
                  <Button type="button" className="comm-pill" onClick={() => act("accept")}>
                    {d.overdue ? "Предложить продолжить" : "Начать общение"}
                  </Button>
                  <Button type="button" onClick={() => open("answer")}>
                    Ответить на вопрос
                  </Button>
                  {!d.extended && !d.overdue && (
                    <Button type="button" onClick={() => open("later")}>
                      Ответить позже
                    </Button>
                  )}
                  <Button type="button" onClick={() => act("decline")}>
                    Неактуально
                  </Button>
                </>
              )}
              {!incoming && d.state === "closed" && d.context.path && (
                <Link to={`/chats/new/${d.context.kind}/${d.context.id}?mode=${d.mode}`}>
                  Предложить продолжить общение
                </Link>
              )}
              {!incoming && d.state === "reconfirm" && (
                <Button type="button" onClick={() => act("accept")}>
                  Подтвердить общение
                </Button>
              )}
              {!incoming && (pending || d.state === "reconfirm") && (
                <Button type="button" onClick={() => act("withdraw")}>
                  Отозвать запрос
                </Button>
              )}
            </div>
          </section>
        )}
      </div>
      {(op.error || r.error || events.error) && (
        <p role="alert">
          {op.error || r.error || events.error}{" "}
          <Button type="button" onClick={sync}>
            Обновить
          </Button>
        </p>
      )}
      {active && (
        <form
          className="comm-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void op.run(async () => {
              if (!r.request || !draft.text.trim()) return;
              await r.request(url + "/messages", json("POST", draft));
              const empty = { text: "", key: crypto.randomUUID() };
              setDraft((current) => (current.key === draft.key ? empty : current));
              pinned.current = true;
              sync();
            });
          }}
        >
          <Button
            type="button"
            aria-label="Предложить договорённость"
            onClick={() => open("agreement")}
          >
            <Plus />
          </Button>
          <Textarea
            aria-label="Сообщение"
            placeholder="Сообщение"
            rows={1}
            maxLength={4000}
            value={draft.text}
            onChange={(e) => setDraft({ text: e.target.value, key: crypto.randomUUID() })}
          />
          <Button
            type="submit"
            className="comm-send"
            aria-label="Отправить сообщение"
            disabled={!draft.text.trim() || op.busy}
          >
            <ArrowUp />
          </Button>
        </form>
      )}
      {panel && (
        <BottomSheet title={names[panel]} close={() => sheet("")}>
          <div className="comm-form">
            {panel === "menu" ? (
              <>
                <Button type="button" onClick={() => act("mute", { muted: !d?.muted })}>
                  {d?.muted ? "Включить уведомления" : "Отключить уведомления"}
                </Button>
                {active && (
                  <Button type="button" onClick={() => act("close")}>
                    Завершить общение
                  </Button>
                )}
                <Button type="button" onClick={() => open("report")}>
                  Пожаловаться
                </Button>
                <Button type="button" onClick={() => open("block")}>
                  Заблокировать
                </Button>
              </>
            ) : panel === "block" ? (
              <Button type="button" onClick={() => act("block")}>
                Прекратить общение и заблокировать
              </Button>
            ) : (
              <>
                {panel === "agreement" && (
                  <>
                    <label>
                      Название
                      <Input value={title} maxLength={150} onChange={(e) => name(e.target.value)} />
                    </label>
                    <label>
                      Ответственная сторона
                      <Select value={who} onChange={(e) => assign(e.target.value)}>
                        <option value="me">Я</option>
                        <option value="peer">Собеседник</option>
                      </Select>
                    </label>
                  </>
                )}
                {["answer", "agreement", "report"].includes(panel) && (
                  <label>
                    {panel === "answer"
                      ? "Ответ"
                      : panel === "report"
                        ? "Причина жалобы"
                        : "Описание"}
                    <Textarea
                      maxLength={panel === "agreement" ? 1000 : 4000}
                      value={text}
                      onChange={(e) => write(e.target.value)}
                    />
                  </label>
                )}
                {["agreement", "later", "reschedule"].includes(panel) && (
                  <label>
                    Дата и время
                    <Input
                      type="datetime-local"
                      value={due}
                      onChange={(e) => date(e.target.value)}
                    />
                  </label>
                )}
                <Button
                  type="button"
                  className="comm-pill"
                  disabled={
                    op.busy ||
                    (panel === "agreement" && (!title.trim() || !due)) ||
                    (["later", "reschedule"].includes(panel) && !due) ||
                    (["answer", "report"].includes(panel) && !text.trim())
                  }
                  onClick={() =>
                    panel === "agreement"
                      ? agreement("propose")
                      : panel === "reschedule" && selected
                        ? agreement("reschedule", selected.id, selected.revision)
                        : act(panel, { text, due: due ? new Date(due).toISOString() : null })
                  }
                >
                  Отправить
                </Button>
              </>
            )}
            {op.error && <p role="alert">{op.error}</p>}
          </div>
        </BottomSheet>
      )}
    </main>
  );
}
