import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { date, json, useRead, useSubmit } from "../interaction/model";
import { Pages } from "../recommendations/Searches";
import { telegramApp } from "../telegram/webapp";
import { Feedback, Frame } from "../trust/Common";
import { Button, Checkbox, Select, Textarea } from "../ui/FormControls";

const api = "/api/v1/billing";
export interface Version {
  id: string;
  price: number;
  currency: string;
  terms: string;
  description: string;
  available: boolean;
}
interface Sub {
  id: string;
  paid_until: string | null;
  state: string;
  cancellation: string | null;
  price: number;
  terms: string;
}
export interface Summary {
  plan: string;
  offer: Version | null;
  subscription: Sub | null;
  features: string[];
  purchasable: boolean;
  test: boolean;
  finance: boolean;
  transition_at: string | null;
  support_url: string | null;
  terms_url: string | null;
}
export interface Payment {
  charge: string;
  amount: number;
  paid_at: string;
  until_at: string;
  first_recurring: boolean;
  refund: string | null;
}
export interface Ticket {
  id: string;
  topic: string;
  charge: string | null;
  body: string;
  status: string;
  reply: string | null;
}
const states: Record<string, string> = {
  pending: "Ожидает подтверждения",
  active: "Действует",
  expired: "Период завершён",
  refunded: "Оплата возвращена",
  revoked: "Доступ отозван",
};
const free =
  "Резюме и портфолио, публикации команд, ручной поиск вакансий и специалистов, избранное, сохранённые запросы, отклики и приглашения.";

export function Billing({
  view = "subscription",
}: {
  view?: "subscription" | "terms" | "support";
}) {
  const r = useRead<Summary>(api);
  const [page, setPage] = useState(1);
  const pay = useRead<Payment[]>(view !== "terms" ? api + "/payments?page=" + page : null);
  const tickets = useRead<Ticket[]>(view === "support" ? api + "/support" : null);
  const [pendingOrder, setPendingOrder] = useState("");
  const [delayedOrder, setDelayedOrder] = useState("");
  const [notice, setNotice] = useState("");
  const { request, refresh: refreshSummary } = r;
  const { refresh: refreshPayments } = pay;
  useEffect(() => {
    if (!pendingOrder || !request) return;
    const readOrder = request;
    const controller = new AbortController();
    let timer: number;
    let attempts = 0;
    async function check() {
      try {
        const order = await readOrder(api + "/orders/" + pendingOrder, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (order.state === "paid") {
          setPendingOrder("");
          setNotice("Платёж подтверждён.");
          refreshSummary();
          refreshPayments();
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      if (++attempts < 12) {
        timer = window.setTimeout(check, 2500);
      } else {
        setPendingOrder("");
        setDelayedOrder(pendingOrder);
        setNotice("Подтверждение пока не поступило.");
      }
    }
    void check();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [pendingOrder, request, refreshSummary, refreshPayments]);
  function invoiceClosed(order: string, result: string) {
    if (result === "cancelled" || result === "failed") {
      setNotice(
        result === "cancelled" ? "Платёжное окно закрыто." : "Telegram сообщил об ошибке оплаты.",
      );
      return;
    }
    setNotice("Проверяем подтверждение Telegram.");
    setPendingOrder(order);
  }
  const [charge, setCharge] = useState(""),
    [body, setBody] = useState(""),
    [topic, setTopic] = useState("question");
  const op = useSubmit(),
    v = r.data?.offer,
    s = r.data?.subscription;
  return (
    <Frame
      heading={
        view === "terms"
          ? "Условия подписки"
          : view === "support"
            ? "Поддержка по платежам"
            : "Подписка"
      }
    >
      <Feedback error={r.error || pay.error || op.error || tickets.error} />
      {notice && <p role="status">{notice}</p>}
      {delayedOrder && (
        <Button
          type="button"
          className="button outline"
          onClick={() => {
            setPendingOrder(delayedOrder);
            setDelayedOrder("");
            setNotice("Проверяем подтверждение Telegram.");
          }}
        >
          Проверить оплату
        </Button>
      )}
      {r.data && view !== "support" && (
        <>
          {r.data.test && <p>Тестовая среда · тестовые Stars</p>}
          {r.data.transition_at && (
            <p>Изменение условий внешнего мониторинга · {date(r.data.transition_at)}.</p>
          )}
          <article className="record-card">
            <h2>{r.data.plan === "plus" ? "Ваш тариф · внятно плюс" : "Ваш тариф · Бесплатный"}</h2>
            <p>{free}</p>
          </article>
          <article className="record-card">
            <h2>внятно плюс</h2>
            <p>
              Постоянный поиск внешних вакансий, несколько активных поисков и подборки сразу,
              ежедневно или раз в неделю.
            </p>
            {v && <p>{v.description}</p>}
            <strong>{v ? `${v.price} Stars за 30 дней` : "Стоимость пока не опубликована"}</strong>
            <p>
              Telegram автоматически продлевает подписку каждые 30 дней. Продление можно отключить в
              этом разделе. Подписка не гарантирует новых вакансий или трудоустройства.
            </p>
            {v && (
              <details open={view === "terms"}>
                <summary>Условия приобретения</summary>
                <p>{v.terms}</p>
              </details>
            )}
            {r.data.terms_url && (
              <a href={r.data.terms_url} rel="noreferrer">
                Опубликованные условия
              </a>
            )}
            {view === "subscription" &&
              r.data.plan !== "plus" &&
              (r.data.purchasable && v ? (
                <Checkout
                  key={v.id}
                  version={v}
                  waiting={!!pendingOrder || !!delayedOrder}
                  closed={invoiceClosed}
                />
              ) : (
                <p>Оформление подписки пока закрыто.</p>
              ))}
          </article>
          {s && (
            <article className="record-card">
              <h2>Состояние подписки</h2>
              <p>{states[s.state]}</p>
              <p>Условия заказа · {s.price} Stars за 30 дней</p>
              {s.paid_until && <p>Оплаченный период до {date(s.paid_until)}</p>}
              <p>
                {s.cancellation === "cancelled"
                  ? "Автопродление отключено"
                  : s.cancellation === "requested" || s.cancellation === "uncertain"
                    ? "Ожидается сверка состояния продления"
                    : "Текущий статус автопродления не подтверждён"}
              </p>
              {s.state === "active" &&
                ["unknown", "uncertain", "requested"].includes(s.cancellation ?? "") && (
                  <Button
                    type="button"
                    className="button outline"
                    disabled={op.busy}
                    onClick={() =>
                      void op.run(async () => {
                        await r.request?.(api + "/subscriptions/" + s.id + "/cancel", {
                          method: "POST",
                        });
                        r.refresh();
                      })
                    }
                  >
                    {s.cancellation === "unknown"
                      ? "Отключить автопродление"
                      : "Повторить отключение автопродления"}
                  </Button>
                )}
            </article>
          )}
          {view === "subscription" && <Link to="/billing/terms">Условия подписки</Link>}
        </>
      )}
      {!!pay.data?.length && (
        <>
          <h2>История платежей</h2>
          {pay.data.map((p) => (
            <article key={p.charge} className="record-card">
              <strong>{p.amount} Stars</strong>
              <p>
                {p.first_recurring ? "Первоначальная оплата" : "Продление"} · {date(p.paid_at)}
              </p>
              {p.refund === "confirmed" && <p>Возврат подтверждён</p>}
            </article>
          ))}
          <Pages page={page} set={setPage} next={pay.data.length === 30} />
        </>
      )}
      {view !== "support" ? (
        <Link to="/billing/support">Поддержка по платежам</Link>
      ) : (
        <>
          <form
            className="record-fields"
            onSubmit={(e) => {
              e.preventDefault();
              void op.run(async () => {
                await r.request?.(
                  api + "/support",
                  json("POST", { topic, body, charge: charge || null }),
                );
                setBody("");
                tickets.refresh();
              });
            }}
          >
            <label>
              Тема
              <Select value={topic} onChange={(e) => setTopic(e.target.value)}>
                <option value="question">Вопрос</option>
                <option value="refund">Запрос возврата</option>
              </Select>
            </label>
            <label>
              Платёж
              <Select
                aria-label="Платёж"
                value={charge}
                required={topic === "refund"}
                onChange={(e) => setCharge(e.target.value)}
              >
                <option value="">Выберите платёж</option>
                {pay.data?.map((p) => (
                  <option key={p.charge} value={p.charge}>
                    {date(p.paid_at)} · {p.amount} Stars · {p.charge.slice(-8)}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Текст обращения
              <Textarea
                required
                minLength={3}
                maxLength={1500}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
            <Button className="button" disabled={op.busy} type="submit">
              Отправить обращение
            </Button>
          </form>
          {tickets.data?.map((t) => (
            <article className="record-card" key={t.id}>
              <p>{t.body}</p>
              <p>{t.reply || "Ожидает рассмотрения"}</p>
            </article>
          ))}
        </>
      )}
      {r.data?.support_url && (
        <a href={r.data.support_url} rel="noreferrer">
          Канал поддержки
        </a>
      )}
    </Frame>
  );
}
function Checkout({
  version,
  waiting,
  closed,
}: {
  version: Version;
  waiting: boolean;
  closed: (order: string, result: string) => void;
}) {
  const { request } = useRead(null),
    op = useSubmit(),
    [consent, agree] = useState(false);
  return (
    <div className="record-fields">
      <label>
        <Checkbox checked={consent} onChange={(e) => agree(e.target.checked)} /> Принимаю условия и
        регулярное списание {version.price} Stars каждые 30 дней
      </label>
      <Button
        type="button"
        disabled={!consent || op.busy || waiting}
        className="button"
        onClick={() =>
          void op.run(async () => {
            if (!request) return;
            const app = telegramApp();
            if (!app?.openInvoice) throw new Error("Для оплаты откройте приложение в Telegram.");
            const order = await request(
              api + "/orders",
              json("POST", { version: version.id, accept: true }),
            );
            const invoice = await request(api + "/orders/" + order.id + "/invoice", {
              method: "POST",
            });
            app.openInvoice(invoice.url, (value) => closed(order.id, value));
          })
        }
      >
        Оформить подписку
      </Button>
      <Feedback error={op.error} />
    </div>
  );
}
