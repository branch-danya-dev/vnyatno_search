import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { usePrivateRequest } from "../api/private";
import { useAccount } from "../api/session";
import { json, useRead, useSubmit } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { Button, Select, Textarea } from "../ui/FormControls";
import {
  api,
  categories,
  categoryTitle,
  date,
  type Limit,
  type RequestRow,
  type TeamInfo,
  title,
} from "./model";

export function Frame({ heading, children }: { heading: string; children: ReactNode }) {
  const nav = useNavigate();
  const back = () => {
    if ((window.history.state?.idx ?? 0) > 0) nav(-1);
    else nav("/work/profile", { replace: true });
  };
  useTelegramBack(back, 3, true);
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <Button type="button" className="button quiet" onClick={back}>
          ← Назад
        </Button>
        <h1>{heading}</h1>
        {children}
      </main>
    </div>
  );
}
export function Feedback({ error, retry }: { error?: string; retry?: () => void }) {
  return error ? (
    <p role="alert">
      {error}{" "}
      {retry && (
        <Button type="button" className="button quiet" onClick={retry}>
          Повторить
        </Button>
      )}
    </p>
  ) : null;
}
export function Write({
  label,
  run,
  children,
}: {
  label: string;
  run: () => Promise<void>;
  children?: ReactNode;
}) {
  const s = useSubmit();
  return (
    <form
      className="record-fields"
      onSubmit={(e) => {
        e.preventDefault();
        void s.run(run);
      }}
    >
      {children}
      <Button disabled={s.busy} className="button outline" type="submit">
        {s.busy ? "Отправка…" : label}
      </Button>
      <Feedback error={s.error} />
    </form>
  );
}
type ReportProps = { kind: string; id: string; available?: boolean };
export function ReportMenu(props: ReportProps) {
  const account = useAccount()?.session.account_id;
  return <ReportForm key={account + ":" + props.kind + ":" + props.id} {...props} />;
}
function ReportForm({ kind, id, available = true }: ReportProps) {
  const request = usePrivateRequest(),
    [open, set] = useState(false),
    [reporting, expand] = useState(false),
    [type, choose] = useState(kind),
    [category, reason] = useState(categories[kind][0]),
    [description, setDescription] = useState(""),
    [sent, done] = useState<RequestRow | null>(null);
  if (!available) return null;
  return (
    <details open={open} onToggle={(e) => set(e.currentTarget.open)}>
      <summary>Дополнительные действия</summary>
      {open &&
        (sent ? (
          <p role="status">
            Жалоба отправлена. <Link to={"/trust/requests/" + sent.id}>Статус обращения</Link>
          </p>
        ) : (
          <details open={reporting} onToggle={(e) => expand(e.currentTarget.open)}>
            <summary>Пожаловаться</summary>
            <Write
              label="Отправить жалобу"
              run={async () => {
                if (request)
                  done(
                    await request(
                      api + "/reports",
                      json("POST", { kind: type, target: id, category, description }),
                    ),
                  );
              }}
            >
              {kind === "interaction" && (
                <label>
                  Объект жалобы
                  <Select
                    aria-label="Объект жалобы"
                    value={type}
                    onChange={(e) => {
                      choose(e.target.value);
                      reason(categories[e.target.value][0]);
                    }}
                  >
                    <option value="interaction">Взаимодействие</option>
                    <option value="participant">Действия другого участника</option>
                  </Select>
                </label>
              )}
              <label>
                Причина жалобы
                <Select
                  aria-label="Причина жалобы"
                  value={category}
                  onChange={(e) => reason(e.target.value)}
                >
                  {categories[type].map((k) => (
                    <option key={k} value={k}>
                      {categoryTitle(type, k)}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                Описание (по желанию)
                <Textarea
                  aria-label="Описание (по желанию)"
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              {kind === "interaction" && (
                <p>
                  Модератор увидит исходные условия предложения и историю действий по этому
                  взаимодействию.
                </p>
              )}
            </Write>
          </details>
        ))}
    </details>
  );
}
type TeamTrustProps = { id: string; manage?: boolean; compact?: boolean };
export function TeamTrust(props: TeamTrustProps) {
  const account = useAccount()?.session.account_id;
  return <TeamTrustView key={account + ":" + props.id} {...props} />;
}
function TeamTrustView({ id, manage = false, compact = false }: TeamTrustProps) {
  const { data, error, refresh, request } = useRead<TeamInfo>(api + "/teams/" + id),
    [evidence, set] = useState(""),
    [open, expand] = useState(false);
  if (!data)
    return compact ? null : error ? (
      <Feedback error={error} retry={refresh} />
    ) : (
      <p role="status">Загрузка сведений команды…</p>
    );
  const v = data.verification,
    m = data.metrics;
  if (compact && !m.sufficient) return null;
  return (
    <section className="record-block">
      <h2>{compact ? "Ответы работодателя" : "Подтверждение и взаимодействия"}</h2>
      {!compact && (
        <p>{v.status === "verified" ? title(v.scope ?? "verified") : title(v.status)}</p>
      )}
      {m.sufficient ? (
        <>
          <p>Ответы на отклики · {m.response_pct}%</p>
          <p>
            Ответы в срок ·{" "}
            {m.timely_pct === null ? "Пока недостаточно данных" : m.timely_pct + "%"}
          </p>
          {m.median_hours !== null && <p>Медианное время ответа · {m.median_hours} ч</p>}
        </>
      ) : (
        <p>Пока недостаточно данных</p>
      )}
      {!compact && (
        <p>
          За 90 дней · релевантных откликов {m.received}, завершённых взаимодействий {m.finished},
          подтверждённых сотрудничеств {m.cooperations}.
        </p>
      )}
      {!compact && data.communication && (
        <section>
          <h3>Профессиональные обращения</h3>
          <p>
            За {data.communication.days} дней · {data.communication.total} обращений
          </p>
          <p>Получили решение · {data.communication.decision_pct}%</p>
          <p>Завершены · {data.communication.processed_pct}%</p>
          <p>Без ответа в срок · {data.communication.missed_pct}%</p>
          {data.communication.median_hours != null && (
            <p>Медиана первого ответа · {data.communication.median_hours.toFixed(1)} ч</p>
          )}
          {data.communication.agreement_pct != null && (
            <p>
              Договорённости в срок · {data.communication.agreement_pct}% из{" "}
              {data.communication.agreements}
            </p>
          )}
        </section>
      )}
      {manage && data.own && (
        <>
          {data.limits?.map((l) => (
            <LimitCard row={l} key={l.id} />
          ))}
          {v.id && <Link to={"/trust/requests/" + v.id}>Заявка и решение</Link>}
          {["unverified", "rejected", "revoked"].includes(v.status) && (
            <details open={open} onToggle={(e) => expand(e.currentTarget.open)}>
              <summary>Подтвердить сведения</summary>
              <Write
                label="Отправить заявку"
                run={async () => {
                  if (request) {
                    await request(
                      api + "/teams/" + id + "/verification",
                      json("POST", { evidence }),
                    );
                    set("");
                    expand(false);
                    refresh();
                  }
                }}
              >
                <label>
                  Подтверждающие сведения
                  <Textarea
                    aria-label="Подтверждающие сведения"
                    minLength={3}
                    maxLength={2000}
                    required
                    value={evidence}
                    onChange={(e) => set(e.target.value)}
                  />
                </label>
                <p>
                  Укажите публичный сайт, репозиторий или корпоративную почту и поясните связь с
                  командой. Паспортные данные не нужны.
                </p>
              </Write>
            </details>
          )}
          <Link to="/trust">Мои ограничения и обращения</Link>
        </>
      )}
    </section>
  );
}
export function LimitCard({ row, children }: { row: Limit; children?: ReactNode }) {
  return (
    <article className="record-card">
      <h3>{title(row.kind)}</h3>
      <span>
        {title(row.target_kind)}
        {row.target ? " · " + row.target : ""}
      </span>
      <p>{row.reason}</p>
      <small>
        С {date(row.starts_at)}
        {row.ends_at ? " до " + date(row.ends_at) : ""}
        {row.cancelled_at ? " · отменено " + date(row.cancelled_at) : ""}
      </small>
      {children}
    </article>
  );
}
export function Paging({
  page,
  more,
  set,
}: {
  page: number;
  more: boolean;
  set: (n: number) => void;
}) {
  return (
    <div className="record-actions">
      {page > 1 && (
        <Button type="button" className="button quiet" onClick={() => set(page - 1)}>
          Предыдущая
        </Button>
      )}
      {more && (
        <Button type="button" className="button quiet" onClick={() => set(page + 1)}>
          Следующая
        </Button>
      )}
    </div>
  );
}
export function Summary({ row, staff = false }: { row: RequestRow; staff?: boolean }) {
  return (
    <article className="record-card">
      <Link to={(staff ? "/trust/staff/" : "/trust/requests/") + row.id}>
        {title(row.kind)} ·{" "}
        {row.category === "appeal" || row.category === "verification"
          ? title(row.target_kind)
          : categoryTitle(row.target_kind, row.category)}
      </Link>
      <p>
        {title(row.status)} · {date(row.updated_at)}
      </p>
      <small>№ {row.id}</small>
    </article>
  );
}
