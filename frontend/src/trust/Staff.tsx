import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { FinanceLink } from "../billing/Links";
import { json, useRead } from "../interaction/model";
import { Button, Input, Select, Textarea } from "../ui/FormControls";
import { Feedback, Frame, LimitCard, Paging, Summary, Write } from "./Common";
import {
  api,
  categoryTitle,
  type Detail,
  date,
  type EventRow,
  type Limit,
  type Page,
  type RequestRow,
  title,
} from "./model";

const tabs = {
  report: "Жалобы",
  verification: "Верификация",
  appeal: "Обжалования",
  limits: "Действующие ограничения",
  audit: "Журнал решений",
};
const statuses = [
  "submitted",
  "reviewing",
  "awaiting_information",
  "confirmed",
  "rejected",
  "closed",
  "verified",
  "revoked",
  "upheld",
  "overturned",
];
export function Staff() {
  const [tab, choose] = useState<keyof typeof tabs>("report"),
    [q, search] = useState(""),
    [status, filter] = useState(""),
    [page, go] = useState(1);
  const queue = useRead<Page<RequestRow>>(
    !["limits", "audit"].includes(tab)
      ? api + "/staff/requests?" + new URLSearchParams({ kind: tab, status, q, page: String(page) })
      : null,
  );
  const limits = useRead<Page<Limit>>(tab === "limits" ? api + "/staff/limits?page=" + page : null),
    audit = useRead<Page<EventRow>>(tab === "audit" ? api + "/staff/audit?page=" + page : null);
  const read = tab === "limits" ? limits : tab === "audit" ? audit : queue;
  return (
    <Frame heading="Пространство модерации">
      {read.data && <FinanceLink />}
      {read.data && <Link to="/trust/staff/notifications">Мониторинг уведомлений</Link>}
      {read.data && <Link to="/trust/staff/sources">Источники вакансий</Link>}
      <fieldset className="filter-tabs" aria-label="Раздел модерации">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((k) => (
          <Button
            type="button"
            className="button filter-tab"
            key={k}
            aria-pressed={tab === k}
            onClick={() => {
              choose(k);
              filter("");
              search("");
              go(1);
            }}
          >
            {tabs[k]}
          </Button>
        ))}
      </fieldset>
      {tab !== "limits" && tab !== "audit" && (
        <>
          <label>
            Номер или код категории
            <Input
              type="search"
              maxLength={80}
              value={q}
              onChange={(e) => {
                search(e.target.value);
                go(1);
              }}
            />
          </label>
          <label>
            Статус обращения
            <Select
              aria-label="Статус обращения"
              value={status}
              onChange={(e) => {
                filter(e.target.value);
                go(1);
              }}
            >
              <option value="">Все статусы</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {title(s)}
                </option>
              ))}
            </Select>
          </label>
        </>
      )}
      <Feedback error={read.error} retry={read.refresh} />
      {!read.error && !read.data && <p role="status">Загрузка…</p>}
      {read.data && !read.data.items.length && <p>Записей пока нет.</p>}
      {queue.data?.items.map((r) => (
        <Summary key={r.id} row={r} staff />
      ))}
      {limits.data?.items.map((l) => (
        <LimitCard row={l} key={l.id}>
          <Link to={"/trust/staff/" + l.request_id}>Открыть решение</Link>
        </LimitCard>
      ))}
      {audit.data?.items.map((e) => (
        <article key={e.id} className="record-card">
          <strong>{title(e.action)}</strong>
          <small>
            {date(e.occurred_at)} · № {e.id} · ответственный {e.actor}
          </small>
          {e.request_id && <Link to={"/trust/staff/" + e.request_id}>Основание решения</Link>}
        </article>
      ))}
      {read.data && <Paging page={page} more={read.data.more} set={go} />}
    </Frame>
  );
}
function Facts({ value }: { value: unknown }) {
  if (value == null || value === "") return <>—</>;
  if (Array.isArray(value))
    return (
      <ul>
        {value.map((v, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Immutable ordered snapshot may contain identical stages.
          <li key={JSON.stringify(v) + i}>
            <Facts value={v} />
          </li>
        ))}
      </ul>
    );
  if (typeof value === "object")
    return (
      <dl>
        {Object.entries(value)
          .filter(([, v]) => v !== null && v !== "")
          .map(([k, v]) => (
            <div key={k}>
              <dt>{title(k)}</dt>
              <dd>
                <Facts value={v} />
              </dd>
            </div>
          ))}
      </dl>
    );
  return <>{title(String(value))}</>;
}
function Actions({ row, refresh }: { row?: Detail; refresh: () => void }) {
  const request = useRead<never>(null).request,
    [action, set] = useState(""),
    [reason, explain] = useState(""),
    [scope, confirm] = useState("representative"),
    [kind, measure] = useState("warning"),
    [end, until] = useState("");
  if (!row) return null;
  const kindActions: Record<string, string[]> = {
    report: ["confirmed", "rejected"],
    verification: ["verified", "rejected"],
    appeal: ["overturned", "upheld"],
  };
  const available = ["submitted", "awaiting_information", "reviewing"].includes(row.status)
    ? ["reviewing", "awaiting_information", ...kindActions[row.kind]].filter(
        (s) => s !== row.status,
      )
    : row.status === "verified"
      ? ["revoked"]
      : row.kind === "report" && ["rejected", "confirmed"].includes(row.status)
        ? ["closed"]
        : [];
  const chosen = available.includes(action) ? action : available[0];
  const base = api + "/staff/requests/" + row.id;
  const after = () => {
    explain("");
    refresh();
  };
  if (!chosen && row.status !== "confirmed" && !row.measures?.length) return null;
  return (
    <>
      <label>
        Основание решения
        <Textarea
          aria-label="Основание решения"
          required
          minLength={3}
          maxLength={600}
          value={reason}
          onChange={(e) => explain(e.target.value)}
        />
      </label>
      <small>
        Укажите факты без имени заявителя, контактов и конфиденциальных материалов. Основание меры
        получает её адресат.
      </small>
      {chosen && (
        <Write
          label="Зафиксировать решение"
          run={async () => {
            await request?.(
              base + "/decision",
              json("POST", {
                action: chosen,
                reason,
                version: row.revision,
                scope: chosen === "verified" ? scope : "",
              }),
            );
            after();
          }}
        >
          <label>
            Решение
            <Select aria-label="Решение" value={chosen} onChange={(e) => set(e.target.value)}>
              {available.map((k) => (
                <option value={k} key={k}>
                  {title(k)}
                </option>
              ))}
            </Select>
          </label>
          {chosen === "verified" && (
            <label>
              Объём подтверждения
              <Select
                aria-label="Объём подтверждения"
                value={scope}
                onChange={(e) => confirm(e.target.value)}
              >
                {[
                  "representative",
                  "project",
                  ...(row.team?.kind === "organization" ? ["organization"] : []),
                ].map((k) => (
                  <option key={k} value={k}>
                    {title(k)}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </Write>
      )}
      {row.kind === "report" && row.status === "confirmed" && (
        <Write
          label="Применить меру"
          run={async () => {
            await request?.(
              base + "/measures",
              json("POST", {
                kind: row.target_kind === "external" ? "hide" : kind,
                reason,
                version: row.revision,
                ends_at: end ? new Date(end).toISOString() : null,
              }),
            );
            after();
          }}
        >
          <label>
            Мера
            <Select
              aria-label="Мера"
              value={row.target_kind === "external" ? "hide" : kind}
              onChange={(e) => measure(e.target.value)}
            >
              {(row.target_kind === "external"
                ? ["hide"]
                : [
                    "warning",
                    "hide",
                    "publication",
                    "applications",
                    "invitations",
                    "suspend_team",
                    "account",
                  ]
              ).map((k) => (
                <option key={k} value={k}>
                  {title(k)}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Действует до
            <Input
              aria-label="Действует до"
              type="datetime-local"
              value={end}
              required={["publication", "applications", "invitations", "account"].includes(kind)}
              onChange={(e) => until(e.target.value)}
            />
          </label>
        </Write>
      )}
      {row.target_kind === "external" &&
        row.category === "rights" &&
        row.status === "confirmed" && (
          <Write
            label="Удалить по требованию правообладателя"
            run={async () => {
              await request?.(base + "/remove-external", json("POST", { reason }));
              after();
            }}
          />
        )}
      {row.measures?.map((l) => (
        <LimitCard key={l.id} row={l}>
          {!l.cancelled_at && (
            <Write
              label="Отменить меру"
              run={async () => {
                await request?.(
                  api + "/staff/limits/" + l.id + "/cancel",
                  json("POST", { reason }),
                );
                after();
              }}
            />
          )}
        </LimitCard>
      ))}
    </>
  );
}
export function RequestDetail({ staff = false }: { staff?: boolean }) {
  const account = useAccount()?.session.account_id;
  const { rid } = useParams();
  return <RequestView key={account + ":" + rid} rid={rid ?? ""} staff={staff} />;
}
function RequestView({ rid, staff }: { rid: string; staff: boolean }) {
  const [text, set] = useState("");
  const {
    data: r,
    error,
    refresh,
    request,
  } = useRead<Detail>(api + (staff ? "/staff" : "") + "/requests/" + rid);
  return (
    <Frame heading={staff ? "Рассмотрение обращения" : "Моё обращение"}>
      <Link to={staff ? "/trust/staff" : "/trust"}>
        {staff ? "К очереди" : "К моим обращениям"}
      </Link>
      <Feedback error={error} retry={refresh} />
      {r ? (
        <>
          <h2>
            {title(r.kind)} · {title(r.status)}
          </h2>
          <p>
            {title(r.target_kind)} · {categoryTitle(r.target_kind, r.category)} · № {r.id}
          </p>
          {r.messages.map((v) => (
            <p key={v.created_at}>{v.body}</p>
          ))}
          {r.team && (
            <p>
              {r.team.name} · {title(r.team.kind)}
            </p>
          )}
          {r.scope && <p>{title(r.scope)}</p>}
          {r.material && (
            <details>
              <summary>Сведения о материале</summary>
              <Facts value={r.material} />
            </details>
          )}
          {r.evidence && (
            <section>
              <h2>Сведения взаимодействия</h2>
              <details>
                <summary>Первоначальные условия</summary>
                <Facts value={r.evidence.original} />
              </details>
              <details>
                <summary>Текущие условия</summary>
                <Facts value={r.evidence.current} />
              </details>
              <ol>
                {r.evidence.events.map((e) => (
                  <li key={e.created_at + e.actor + e.kind}>
                    {date(e.created_at)} · {title(e.actor)} · {title(e.kind)}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {r.restriction && <LimitCard row={r.restriction} />}
          <section>
            <h2>История рассмотрения</h2>
            <ol>
              {r.history.map((e) => (
                <li key={e.occurred_at + e.action}>
                  {date(e.occurred_at)} · {title(e.action)}
                  {staff && e.actor && <small> · Сотрудник №{e.actor}</small>}
                  {e.reason && <p>{e.reason}</p>}
                </li>
              ))}
            </ol>
          </section>
          {!staff && r.status === "awaiting_information" && (
            <Write
              label="Отправить уточнение"
              run={async () => {
                await request?.(api + "/requests/" + rid + "/reply", json("POST", { text }));
                set("");
                refresh();
              }}
            >
              <label>
                Уточнение
                <Textarea
                  aria-label="Уточнение"
                  minLength={3}
                  maxLength={2000}
                  required
                  value={text}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
            </Write>
          )}
        </>
      ) : (
        !error && <p role="status">Загрузка обращения…</p>
      )}
      {staff && <Actions row={r} refresh={refresh} />}
    </Frame>
  );
}
