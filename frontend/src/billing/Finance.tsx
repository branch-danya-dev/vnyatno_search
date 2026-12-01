import { useState } from "react";
import { date, json, useRead, useSubmit } from "../interaction/model";
import { Pages } from "../recommendations/Searches";
import { Feedback, Frame } from "../trust/Common";
import type { Payment, Ticket, Version } from "./Billing";

const api = "/api/v1/trust/staff/billing";
interface Config {
  realm: string;
  sales: boolean;
  enforce: boolean;
  transition_at: string | null;
  balance: number | null;
  last_reconciled: string | null;
}
interface ConfigDraft {
  sales?: boolean;
  enforce?: boolean;
  available?: boolean;
  when?: string;
}
interface Data {
  config: Config;
  version: Version | null;
  metrics: Record<string, number>;
  tickets: (Ticket & {
    owner_id: number;
    amount: number | null;
    paid_at: string | null;
    refund: string | null;
  })[];
  payments: Payment[];
  subscriptions: { id: string; until_at: string | null; cancellation: string }[];
  issues: { code: string; reference: string }[];
  audit: {
    id: number;
    action: string;
    at_time: string;
    actor: number | null;
    reference: string;
    reason: string;
  }[];
}
export function Finance() {
  const [page, set] = useState(1),
    r = useRead<Data>(api + "?page=" + page),
    op = useSubmit();
  const [price, setPrice] = useState(""),
    [terms, setTerms] = useState(""),
    [description, setDescription] = useState(""),
    [reasons, edit] = useState<Record<string, string>>({}),
    [controls, setControls] = useState<ConfigDraft>({});
  const d = r.data;
  const submit = (path: string, method: string, body?: unknown) =>
    op.run(async () => {
      await r.request?.(api + path, body ? json(method, body) : { method });
      r.refresh();
    });
  return (
    <Frame heading="Монетизация">
      <Feedback error={r.error || op.error} />
      {d && (
        <>
          <p>
            {d.config.realm === "production" ? "Основная среда" : "Тестовая среда"} ·{" "}
            {d.config.sales ? "Продажи включены" : "Продажи отключены"}
          </p>
          <dl>
            {Object.entries({
              active: "Активные подписки",
              initial: "Первоначальные оплаты",
              renewals: "Продления",
              ended: "Завершённые подписки",
              received: "Получено Stars",
              refunded: "Возвращено Stars",
              net: "После возвратов, Stars",
            }).map(([k, label]) => (
              <div key={k}>
                <dt>{label}</dt>
                <dd>{d.metrics[k]}</dd>
              </div>
            ))}
          </dl>
          <form
            className="record-fields"
            onSubmit={(e) => {
              e.preventDefault();
              void submit("/versions", "POST", { price: Number(price), terms, description });
            }}
          >
            <h2>Новая версия тарифа</h2>
            {d.version && <p>Текущая стоимость · {d.version.price} Stars</p>}
            <label>
              Стоимость в Stars
              <input
                type="number"
                min="1"
                max="10000"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <label>
              Описание
              <input
                minLength={3}
                maxLength={255}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label>
              Условия приобретения
              <textarea
                minLength={10}
                required
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
              />
            </label>
            <button type="submit" disabled={op.busy}>
              Создать версию тарифа
            </button>
          </form>
          <ConfigForm
            cfg={d.config}
            available={d.version?.available ?? false}
            draft={controls}
            change={(value) => setControls((previous) => ({ ...previous, ...value }))}
            busy={op.busy}
            save={(b) =>
              void op.run(async () => {
                await r.request?.(api + "/config", json("PUT", b));
                setControls((previous) => (previous === controls ? {} : previous));
                r.refresh();
              })
            }
          />
          <h2>Обращения</h2>
          {d.tickets.map((t) => (
            <article key={t.id} className="record-card">
              <strong>
                {t.topic === "refund" ? "Запрос возврата" : "Вопрос об оплате"} · {t.owner_id}
              </strong>
              {t.charge && t.paid_at && (
                <p>
                  Платёж {t.charge} · {t.amount} Stars · {date(t.paid_at)}
                </p>
              )}
              <p>{t.body}</p>
              {t.status === "open" ? (
                <>
                  <label>
                    Ответ или основание
                    <input
                      value={reasons[t.id] ?? ""}
                      onChange={(e) => edit({ ...reasons, [t.id]: e.target.value })}
                    />
                  </label>
                  {(t.topic === "refund" && (!t.refund || t.refund === "declined")
                    ? ["refund", "reply"]
                    : ["reply"]
                  ).map((action) => (
                    <button
                      type="button"
                      disabled={op.busy || (reasons[t.id]?.length ?? 0) < 3}
                      key={action}
                      onClick={() =>
                        void submit("/support/" + t.id + "/" + action, "POST", {
                          reason: reasons[t.id],
                        })
                      }
                    >
                      {action === "refund" ? "Подтвердить возврат" : "Ответить участнику"}
                    </button>
                  ))}
                </>
              ) : (
                <p>{t.reply}</p>
              )}
            </article>
          ))}
          <h2>Подписки и платежи</h2>
          {d.subscriptions.map((s) => (
            <p key={s.id}>
              {s.id} · {s.until_at ? date(s.until_at) : "Ожидание"}
            </p>
          ))}
          {d.payments.map((p) => (
            <p key={p.charge}>
              {date(p.paid_at)} · {p.amount} Stars · {p.refund || "Подтверждён"}
            </p>
          ))}
          <h2>Сверка с Telegram</h2>
          <p>
            {d.config.last_reconciled ? date(d.config.last_reconciled) : "Ещё не выполнялась"}
            {d.config.balance !== null && ` · Баланс ${d.config.balance} Stars`}
          </p>
          <button
            type="button"
            disabled={op.busy}
            onClick={() => void submit("/reconcile", "POST")}
          >
            Выполнить сверку
          </button>
          {d.issues.map((i) => (
            <p key={i.code + i.reference}>
              {i.code} · {i.reference}
            </p>
          ))}
          <h2>Финансовый журнал</h2>
          {d.audit.map((a) => (
            <p key={a.id}>
              {date(a.at_time)} · {a.action}
              {a.actor && ` · Участник ${a.actor}`}
              {a.reference && ` · ${a.reference}`}
              {a.reason && ` · ${a.reason}`}
            </p>
          ))}
          <Pages
            page={page}
            set={set}
            next={[d.audit, d.tickets, d.subscriptions, d.payments, d.issues].some(
              (x) => x.length === 30,
            )}
          />
        </>
      )}
    </Frame>
  );
}
function ConfigForm({
  cfg,
  available,
  draft,
  change,
  busy,
  save,
}: {
  cfg: Config;
  available: boolean;
  draft: ConfigDraft;
  change: (v: ConfigDraft) => void;
  busy: boolean;
  save: (v: unknown) => void;
}) {
  const sales = draft.sales ?? cfg.sales,
    enforce = draft.enforce ?? cfg.enforce,
    visible = draft.available ?? available,
    when = draft.when ?? (cfg.transition_at ? localDateTime(cfg.transition_at) : "");
  return (
    <form
      className="record-fields"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          sales,
          enforce,
          available: visible,
          transition_at: when ? new Date(when).toISOString() : null,
        });
      }}
    >
      <h2>Доступность</h2>
      <label>
        <input
          type="checkbox"
          checked={visible}
          onChange={(e) => change({ available: e.target.checked })}
        />{" "}
        Тариф доступен для покупки
      </label>
      <label>
        <input
          type="checkbox"
          checked={sales}
          onChange={(e) => change({ sales: e.target.checked })}
        />{" "}
        Продажа новых подписок
      </label>
      <label>
        <input
          type="checkbox"
          checked={enforce}
          onChange={(e) => change({ enforce: e.target.checked })}
        />{" "}
        Применять платные права
      </label>
      <label>
        Начало ограничений
        <input
          type="datetime-local"
          value={when}
          onChange={(e) => change({ when: e.target.value })}
        />
      </label>
      <button type="submit" disabled={busy}>
        Сохранить доступность
      </button>
    </form>
  );
}
function localDateTime(value: string) {
  const time = new Date(value);
  return new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
