import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Formal } from "../communication/Inbox";
import { remuneration, statusLabel } from "../offer/model";
import { OfferPage } from "../offer/OfferPage";
import { Collection } from "../portfolio/Views";
import type { Resume } from "../resume/model";
import { Preview } from "../resume/Preview";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { ReportMenu } from "../trust/Common";
import { Button, Checkbox, Input, Textarea } from "../ui/FormControls";
import {
  type Action,
  actionNames,
  type Counts,
  type Detail,
  date,
  endpoint,
  expected,
  json,
  type Row,
  states,
  useRead,
  useSubmit,
} from "./model";

const mineTabs = {
  applications: "Мои отклики",
  invitations: "Приглашения",
  discussion: "В обсуждении",
  history: "История",
};
const teamTabs = {
  new: "Новые",
  reviewing: "На рассмотрении",
  discussion: "В обсуждении",
  invitations: "Приглашённые",
  history: "Завершённые",
};
const events: Record<string, string> = {
  sent: "Отправлено",
  review: "Начато рассмотрение",
  accept: "Интерес подтверждён",
  decline: "Отказ",
  withdraw: "Отозвано",
  complete: "Подтверждено сотрудничество",
  close: "Обсуждение завершено",
  contact_shared: "Передан контакт",
  contact_revoked: "Доступ к контакту отозван",
};
const mePath = "/work/profile/interactions";
const teamPath = (tid: string, oid: string) => `/hire/hiring/${tid}/${oid}/candidates`;
export function ProfileInteractions() {
  const { data } = useRead<Counts>("/api/v1/me/interactions/counts");
  return (
    <section className="record-block">
      <Link className="button outline" to={mePath}>
        Отклики и приглашения
      </Link>
      {!!data?.unread && <p>Непросмотренных событий: {data.unread}</p>}
    </section>
  );
}
export function CandidateLink({ tid, oid, counts }: { tid: string; oid: string; counts?: Counts }) {
  const row = counts?.items?.find((x) => x.offer_id === oid);
  return (
    <div>
      <Link className="button outline" to={teamPath(tid, oid)}>
        Кандидаты
      </Link>
      {counts && (
        <p>
          Новые отклики: {row?.new ?? 0} · На рассмотрении: {row?.reviewing ?? 0} · Обсуждения:{" "}
          {row?.discussion ?? 0} · Отправленные приглашения: {row?.invitations ?? 0}
        </p>
      )}
      {!!row?.unread && <p>Непросмотренных событий: {row.unread}</p>}
    </div>
  );
}
function actionLabel(a: Action, row: Row) {
  return a === "accept" && row.direction === "invitation"
    ? "Принять приглашение"
    : a === "decline" && row.direction === "invitation"
      ? "Отклонить приглашение"
      : actionNames[a];
}
function Status({ r }: { r: Row }) {
  return (
    <>
      <p>
        <strong>{states[r.status]}</strong> · {date(r.updated_at)}
      </p>
      <p>
        Предложение ·{" "}
        {r.offer_status === "expired"
          ? "Срок истёк"
          : (statusLabel[r.offer_status as keyof typeof statusLabel] ?? r.offer_status)}
      </p>
      {r.reply_time && (
        <p>
          Заявленный срок ответа · {r.reply_time}
          {r.due_at && ` · до ${date(r.due_at)}`}
        </p>
      )}
      {r.overdue && <p>Заявленный срок ответа превышен.</p>}
    </>
  );
}
function Intro({ r }: { r: Row }) {
  return (
    <>
      <p>
        {[r.first_name, r.last_name].filter(Boolean).join(" ")}
        {r.position && ` · ${r.position}`}
      </p>
      {r.position && (
        <>
          <p>{expected(r.expected_salary, r.currency, r.tax, r.salary_period)}</p>
          <p>
            {r.no_experience
              ? "Без опыта работы"
              : r.experience_months
                ? `Стаж: ${r.experience_months} мес.`
                : "Стаж не указан"}
          </p>
          <p>{r.skills?.slice(0, 8).join(" · ")}</p>
        </>
      )}
      {r.message && <p>{r.message}</p>}
    </>
  );
}
export function Inbox({ team = false }: { team?: boolean }) {
  const { tid, oid } = useParams(),
    navigate = useNavigate(),
    [params, setParams] = useSearchParams();
  const tabs: Record<string, string> = team ? teamTabs : mineTabs;
  const filter = params.get("bucket") ?? "",
    bucket = Object.hasOwn(tabs, filter) ? filter : Object.keys(tabs)[0];
  const page = Math.max(1, Number(params.get("page")) || 1);
  const url = team
    ? `/api/v1/me/teams/${tid}/offers/${oid}/interactions`
    : "/api/v1/me/interactions";
  const { data, error, refresh, request } = useRead<{ items: Row[]; total: number; size: number }>(
    `${url}?bucket=${bucket}&page=${page}`,
  );
  const send = useSubmit();
  const back = () => navigate(team ? "/hire/hiring" : "/work/profile");
  useTelegramBack(back, 3, true);
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <Button type="button" className="button quiet" onClick={back}>
          ← Назад
        </Button>
        <h1>{team ? "Кандидаты по предложению" : "Отклики и приглашения"}</h1>
        <div className="record-actions">
          {Object.entries(tabs).map(([k, label]) => (
            <Button
              type="button"
              className="button outline"
              key={k}
              aria-pressed={k === bucket}
              onClick={() => setParams({ bucket: k })}
            >
              {label}
            </Button>
          ))}
        </div>
        {error ? (
          <p role="alert">
            {error}{" "}
            <Button type="button" onClick={refresh}>
              Повторить
            </Button>
          </p>
        ) : !request ? (
          <p>Откройте приложение через Telegram.</p>
        ) : !data ? (
          <p role="status">Загрузка…</p>
        ) : (
          <>
            <p>Найдено: {data.total}</p>
            {!data.items.length && <p>В этой категории пока нет взаимодействий.</p>}
            {data.items.map((r) => (
              <article className="record-card" key={r.id}>
                <h2>
                  <Link to={`/interactions/${r.id}`}>{r.title}</Link>
                </h2>
                <p>{r.team_name}</p>
                <strong>{remuneration({ ...r, payments: r.payments ?? [] })}</strong>
                {team ? <Intro r={r} /> : <p>Резюме · {r.position || "Снято с публикации"}</p>}
                <p>
                  {r.direction === "application" ? "Отклик" : "Приглашение"} · {date(r.created_at)}
                </p>
                <Status r={r} />
                {!team && r.actions.length > 0 && (
                  <p>
                    {r.direction === "invitation" && r.status === "pending"
                      ? "Ожидается ваш ответ"
                      : "Доступные действия"}
                    {" · "}
                    {r.actions.map((a) => actionLabel(a, r)).join(" · ")}
                  </p>
                )}
                {!!r.unread && <p>Новые события: {r.unread}</p>}
                <div className="record-actions">
                  <Link className="button outline" to={`/interactions/${r.id}`}>
                    Открыть взаимодействие
                  </Link>
                  {team &&
                    r.actions
                      .filter((a) => a === "review" || a === "accept")
                      .map((a) => (
                        <Button
                          className="button outline"
                          type="button"
                          disabled={send.busy}
                          key={a}
                          onClick={() =>
                            void send.run(async () => {
                              if (request) {
                                await request(
                                  `${endpoint}/${r.id}/actions`,
                                  json("POST", { action: a, version: r.version }),
                                );
                                refresh();
                              }
                            })
                          }
                        >
                          {actionLabel(a, r)}
                        </Button>
                      ))}
                </div>
              </article>
            ))}
            <div className="record-actions">
              {page > 1 && (
                <Button type="button" onClick={() => setParams({ bucket, page: String(page - 1) })}>
                  Предыдущая
                </Button>
              )}
              {page * data.size < data.total && (
                <Button type="button" onClick={() => setParams({ bucket, page: String(page + 1) })}>
                  Следующая
                </Button>
              )}
            </div>
          </>
        )}
        {send.error && (
          <p role="alert">
            {send.error}{" "}
            <Button type="button" onClick={refresh}>
              Обновить
            </Button>
          </p>
        )}
      </main>
    </div>
  );
}

export function Interaction() {
  const { state } = useLocation();
  const { iid } = useParams(),
    navigate = useNavigate();
  const url = `${endpoint}/${iid}`,
    { data: r, error, refresh, request } = useRead<Detail>(url);
  const last = r?.history.at(-1)?.id,
    unread = r?.unread;
  useEffect(() => {
    if (request && last && unread)
      void request(`${url}/seen?through=${last}`, { method: "POST" }).catch(() => {});
  }, [request, url, last, unread]);
  const back = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else
      navigate(r?.side === "employer" ? teamPath(r.team_id, r.offer_id) : mePath, {
        replace: true,
      });
  };
  useTelegramBack(back, 3, true);
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <Button className="button quiet" type="button" onClick={back}>
          ← Назад
        </Button>
        {r ? (
          <>
            {state?.existing && (
              <p role="status">
                По этому предложению уже есть взаимодействие. Ниже указаны переданная версия резюме
                и текущий статус.
              </p>
            )}
            <Formal id={r.id} />
            <DetailBody key={r.id} r={r} refresh={refresh} />
          </>
        ) : error ? (
          <p role="alert">
            {error}{" "}
            <Button type="button" onClick={refresh}>
              Повторить
            </Button>
          </p>
        ) : (
          <p role="status">
            {request ? "Загрузка взаимодействия…" : "Откройте приложение через Telegram."}
          </p>
        )}
        {iid && <ReportMenu kind="interaction" id={iid} available={!!r} />}
      </main>
    </div>
  );
}
function DetailBody({ r, refresh }: { r: Detail; refresh: () => void }) {
  const inviteConsent =
    r.side === "candidate" && r.direction === "invitation" && r.actions.includes("accept");
  const own = useRead<Resume>(inviteConsent ? `/api/v1/me/resumes/${r.resume_id}` : null);
  const [note, setNote] = useState(""),
    [username, setName] = useState(""),
    [consentVersion, agree] = useState<number | null>(null);
  const [showPortfolio, showWorks] = useState(false);
  const consent =
    !!own.data && own.data.status !== "archived" && consentVersion === own.data.revision;
  const send = useSubmit(),
    url = `${endpoint}/${r.id}`;
  const update = (path: string, method: string, body: object) =>
    void send.run(async () => {
      if (!own.request) return;
      await own.request(url + path, json(method, { version: r.version, ...body }));
      refresh();
    });
  return (
    <>
      <p>
        {r.direction === "application" ? "Отклик" : "Приглашение"} · {date(r.created_at)}
      </p>
      <h1>{r.title}</h1>
      <p>{r.team_name}</p>
      <strong>{remuneration(r.original.data)}</strong>
      <Status r={r} />
      <Intro r={r} />
      <details>
        <summary>Условия на момент отправки</summary>
        <OfferPage row={r.original} teamPublished={false} />
      </details>
      {r.current && (
        <details>
          <summary>Условия предложения изменились · посмотреть новую версию</summary>
          <OfferPage row={r.current} teamPublished={false} />
        </details>
      )}
      {r.resume ? (
        <details>
          <summary>Открыть переданную версию резюме</summary>
          <Preview row={r.resume} />
        </details>
      ) : r.public_resume ? (
        <Link to={`/resumes/${r.resume_id}`}>Посмотреть опубликованное резюме</Link>
      ) : null}
      {r.side === "employer" && (
        <section>
          <Button
            className="button outline"
            type="button"
            aria-expanded={showPortfolio}
            onClick={() => showWorks(!showPortfolio)}
          >
            Портфолио кандидата
          </Button>
          {showPortfolio && (
            <Collection mode="hire" path={`/api/v1/interactions/${r.id}/portfolio`} />
          )}
        </section>
      )}
      {inviteConsent && (
        <section className="record-block">
          <p>
            При принятии команда получит текущую версию вашего резюме без фотографии до завершения
            взаимодействия. В истории останется краткая карточка.
          </p>
          {own.data ? (
            <>
              <details>
                <summary>Проверить передаваемое резюме</summary>
                <Preview row={own.data} />
              </details>
              <label>
                <Checkbox
                  checked={consent}
                  onChange={(e) => agree(e.target.checked ? (own.data?.revision ?? null) : null)}
                />{" "}
                Передать эту версию команде «{r.team_name}»
              </label>
            </>
          ) : (
            <p>{own.error || "Загрузка резюме…"}</p>
          )}
        </section>
      )}
      {(r.actions.includes("decline") || r.actions.includes("close")) && (
        <label className="record-field">
          Комментарий при отказе или закрытии (по желанию)
          <Textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      <div className="record-actions">
        {r.actions.map((a) => (
          <Button
            type="button"
            className="button outline"
            key={a}
            disabled={send.busy || (a === "accept" && inviteConsent && (!consent || !own.data))}
            onClick={() =>
              update("/actions", "POST", {
                action: a,
                note: a === "decline" || a === "close" ? note : "",
                share_resume_revision: a === "accept" && inviteConsent ? own.data?.revision : null,
              })
            }
          >
            {actionLabel(a, r)}
          </Button>
        ))}
      </div>
      {r.status === "discussion" && (
        <section className="record-block">
          <h2>Обмен контактами</h2>
          {(r.candidate_confirmed || r.employer_confirmed) && (
            <p>Одна сторона подтвердила сотрудничество. Ожидается подтверждение второй стороны.</p>
          )}
          {r.contacts.map((c) =>
            c.side === r.side ? (
              <p key={c.side}>Ваш переданный контакт · @{c.username}</p>
            ) : (
              <p key={c.side}>
                <a href={`https://t.me/${c.username}`} target="_blank" rel="noopener noreferrer">
                  Открыть Telegram · @{c.username}
                </a>
              </p>
            ),
          )}
          <form
            className="record-editor"
            onSubmit={(e) => {
              e.preventDefault();
              update("/contact", "PUT", { username });
            }}
          >
            <label className="record-field">
              Ваш Telegram username
              <Input
                value={username}
                required
                pattern="@?[A-Za-z][A-Za-z0-9_]{3,30}[A-Za-z0-9]"
                maxLength={33}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <p>Контакт увидит только вторая сторона этого обсуждения.</p>
            <Button className="button outline" type="submit" disabled={send.busy}>
              Передать мой контакт
            </Button>
          </form>
          {r.contacts.some((c) => c.side === r.side) && (
            <Button
              type="button"
              className="button quiet"
              disabled={send.busy}
              onClick={() => update("/contact", "PUT", { username: null })}
            >
              Отозвать контакт
            </Button>
          )}
        </section>
      )}
      {send.error && (
        <p role="alert">
          {send.error}{" "}
          <Button type="button" onClick={refresh}>
            Обновить
          </Button>
        </p>
      )}
      <section className="record-block">
        <h2>История взаимодействия</h2>
        <ol>
          {r.history.map((e) => (
            <li key={e.id}>
              {date(e.created_at)} · {e.actor === "candidate" ? "Соискатель" : "Работодатель"} ·{" "}
              {events[e.kind] ?? states[e.status]}
              {e.note && <p>{e.note}</p>}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
