import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { usePrivateRequest } from "../api/private";
import { json, useRead, useSubmit } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { api, categories, date, type Limit, type RequestRow, type TeamInfo, title } from "./model";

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
        <button type="button" className="button quiet" onClick={back}>
          ← Назад
        </button>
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
        <button type="button" className="button quiet" onClick={retry}>
          Повторить
        </button>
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
      <button disabled={s.busy} className="button outline" type="submit">
        {s.busy ? "Отправка…" : label}
      </button>
      <Feedback error={s.error} />
    </form>
  );
}
export function ReportMenu({ kind, id }: { kind: string; id: string }) {
  const request = usePrivateRequest(),
    [open, set] = useState(false),
    [type, choose] = useState(kind),
    [category, reason] = useState(categories[kind][0]),
    [description, setDescription] = useState(""),
    [sent, done] = useState<RequestRow | null>(null);
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>Дополнительные действия</summary>
      {open &&
        (sent ? (
          <p role="status">
            Жалоба отправлена. <Link to={"/trust/requests/" + sent.id}>Статус обращения</Link>
          </p>
        ) : (
          <details>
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
                  <select
                    aria-label="Объект жалобы"
                    value={type}
                    onChange={(e) => {
                      choose(e.target.value);
                      reason(categories[e.target.value][0]);
                    }}
                  >
                    <option value="interaction">Взаимодействие</option>
                    <option value="participant">Действия другого участника</option>
                  </select>
                </label>
              )}
              <label>
                Причина жалобы
                <select
                  aria-label="Причина жалобы"
                  value={category}
                  onChange={(e) => reason(e.target.value)}
                >
                  {categories[type].map((k) => (
                    <option key={k} value={k}>
                      {title(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Описание (по желанию)
                <textarea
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
export function TeamTrust({
  id,
  manage = false,
  compact = false,
}: {
  id: string;
  manage?: boolean;
  compact?: boolean;
}) {
  const { data, error, refresh, request } = useRead<TeamInfo>(api + "/teams/" + id),
    [evidence, set] = useState("");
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
      {manage && data.own && (
        <>
          {data.limits?.map((l) => (
            <LimitCard row={l} key={l.id} />
          ))}
          {v.id && <Link to={"/trust/requests/" + v.id}>Заявка и решение</Link>}
          {["unverified", "rejected", "revoked"].includes(v.status) && (
            <details>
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
                    refresh();
                  }
                }}
              >
                <label>
                  Подтверждающие сведения
                  <textarea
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
        <button type="button" className="button quiet" onClick={() => set(page - 1)}>
          Предыдущая
        </button>
      )}
      {more && (
        <button type="button" className="button quiet" onClick={() => set(page + 1)}>
          Следующая
        </button>
      )}
    </div>
  );
}
export function Summary({ row, staff = false }: { row: RequestRow; staff?: boolean }) {
  return (
    <article className="record-card">
      <Link to={(staff ? "/trust/staff/" : "/trust/requests/") + row.id}>
        {title(row.kind)} ·{" "}
        {title(
          row.category === "appeal" || row.category === "verification"
            ? row.target_kind
            : row.category,
        )}
      </Link>
      <p>
        {title(row.status)} · {date(row.updated_at)}
      </p>
      <small>№ {row.id}</small>
    </article>
  );
}
