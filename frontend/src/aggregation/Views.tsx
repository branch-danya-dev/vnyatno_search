import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { Bookmark } from "../favorites/store";
import { json, useRead } from "../interaction/model";
import { day, type OfferHit } from "../offer/model";
import { OfferCard } from "../offer/OfferPage";
import { Feedback, Frame, ReportMenu, Write } from "../trust/Common";
import { Button, Input } from "../ui/FormControls";

type Vacancy = {
  id: string;
  team_name: string;
  external_source: string;
  source_name: string;
  published_at: string | null;
  fields: OfferHit & Record<string, string>;
  url: string;
  apply_url: string | null;
  sources: { name: string; url: string }[];
};
export function ExternalVacancy() {
  const { vid } = useParams();
  const { data: v, error, refresh } = useRead<Vacancy>("/api/v1/external-vacancies/" + vid);
  return (
    <Frame heading="Внешняя вакансия">
      <Link to="/work/feed">К ленте</Link>
      <Feedback error={error} retry={refresh} />
      {!v && !error && <p role="status">Загрузка вакансии…</p>}
      {v && (
        <>
          <OfferCard
            row={{
              ...v.fields,
              ...v,
              published_at: v.published_at ?? "",
              kind: "job",
              payments: [],
              assignment: { kind: null, amount: null, currency: null },
              step_count: 0,
            }}
          />
          {Object.entries({
            description: "Описание",
            responsibilities: "Обязанности",
            requirements: "Требования",
            required_skills: "Компетенции",
            experience: "Опыт",
            direction: "Направление",
          }).map(
            ([k, label]) =>
              v.fields[k] && (
                <p key={k}>
                  <strong>{label}</strong>
                  <br />
                  {v.fields[k]}
                </p>
              ),
          )}
          <p>Этапы отбора и тестовое задание · Не указано</p>
          <p>Отклик и дальнейшее общение проходят на сайте источника.</p>
          <a
            className="button primary"
            href={v.apply_url || v.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            К вакансии
          </a>
          <Bookmark mode="work" kind="external" id={v.id} />
          <p>Источники</p>
          {v.sources.map((s) => (
            <a
              key={s.url + s.name}
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {s.name}
            </a>
          ))}
        </>
      )}
      <ReportMenu kind="external" id={vid ?? ""} available={!!v} />
    </Frame>
  );
}
type Run = {
  id: number;
  state: string;
  inserted: number;
  updated: number;
  duplicates: number;
  closed: number;
  seen: number;
  invalid: number;
  error: string | null;
};
type Source = {
  code: string;
  name: string;
  status: string;
  permission: string;
  material_scope: string;
  terms_url: string;
  interval_hours: number;
  last_success: string | null;
  last_attempt: string | null;
  failure: string | null;
  active_count: number;
  latest: Run | null;
};
const labels: Record<string, string> = {
  draft: "Черновик",
  active: "Активен",
  paused: "Приостановлен",
  disabled: "Отключён",
  error: "Ошибка",
  confirmed: "Подтверждено",
  pending: "Ожидает проверки",
  denied: "Отказано",
  queued: "В очереди",
  running: "Выполняется",
  ok: "Завершён",
  failed: "Ошибка",
  cancelled: "Отменён",
};
const root = "/api/v1/trust/staff/vacancy-sources";
type SourceDraft = { hours?: string; open?: boolean; page?: number };
function SourcePanel({
  source: s,
  admin,
  refresh,
  draft,
  change,
}: {
  source: Source;
  admin: boolean;
  refresh: () => void;
  draft: SourceDraft;
  change: (value: Partial<SourceDraft>, savedHours?: string) => void;
}) {
  const hours = draft.hours ?? String(s.interval_hours),
    open = draft.open ?? false,
    page = draft.page ?? 1;
  const runs = useRead<Run[]>(open ? root + "/" + s.code + "/runs?page=" + page : null);
  const apply = async (action: string) => {
    await runs.request?.(
      root + "/" + s.code,
      json("POST", { action, ...(action === "schedule" ? { hours: Number(hours) } : {}) }),
    );
    if (action === "schedule") change({ hours: undefined }, hours);
    refresh();
    runs.refresh();
  };
  const actions: Record<string, string> = {
    ...(admin ? { activate: "Активировать", sync: "Запустить синхронизацию" } : {}),
    pause: "Приостановить",
    disable: "Отключить",
  };
  return (
    <article className="record-card record-fields">
      <h2>{s.name}</h2>
      <p>
        {labels[s.status]} · Разрешение: {labels[s.permission]}
      </p>
      <p>{s.material_scope}</p>
      <a href={s.terms_url} rel="noreferrer" target="_blank">
        Условия источника
      </a>
      <p>Актуальных вакансий · {s.active_count}</p>
      <p>
        Последняя попытка · {s.last_attempt ? day(s.last_attempt) : "Ещё не запускался"}. Успешная
        синхронизация · {s.last_success ? day(s.last_success) : "Ещё не было"}.
      </p>
      {s.failure && <p role="alert">{s.failure}</p>}
      {s.latest && <Counts run={s.latest} />}
      <div className="record-actions">
        {Object.entries(actions)
          .filter(([a]) =>
            a === "activate"
              ? s.permission === "confirmed" && !["active", "error"].includes(s.status)
              : a === "sync"
                ? ["active", "error"].includes(s.status)
                : true,
          )
          .map(([a, label]) => (
            <Write key={a} label={label} run={() => apply(a)} />
          ))}
      </div>
      {admin && (
        <Write label="Сохранить период" run={() => apply("schedule")}>
          <label>
            Период обновления, ч
            <Input
              type="number"
              min="1"
              max="168"
              value={hours}
              onChange={(e) => change({ hours: e.target.value })}
              required
            />
          </label>
        </Write>
      )}
      <Button type="button" className="button quiet" onClick={() => change({ open: !open })}>
        История запусков
      </Button>
      {open && (
        <>
          <Feedback error={runs.error} retry={runs.refresh} />
          {runs.data?.map((r) => (
            <Counts run={r} key={r.id} />
          ))}
          {runs.data?.length === 0 && <p>Запусков пока нет.</p>}
          {page > 1 && (
            <Button type="button" onClick={() => change({ page: page - 1 })}>
              Назад
            </Button>
          )}
          {runs.data?.length === 30 && (
            <Button type="button" onClick={() => change({ page: page + 1 })}>
              Дальше
            </Button>
          )}
        </>
      )}
    </article>
  );
}
function Counts({ run: r }: { run: Run }) {
  return (
    <p>
      Запуск №{r.id} · {labels[r.state]}. Новых {r.inserted}, обновлено {r.updated}, дублей{" "}
      {r.duplicates}, закрыто {r.closed}.{r.invalid > 0 && " Пропущено строк: " + r.invalid + "."}{" "}
      {r.error && " " + r.error}
    </p>
  );
}
export function SourcesAdmin() {
  const account = useAccount()?.session.account_id;
  return <SourcesView key={account} />;
}
function SourcesView() {
  const [drafts, setDrafts] = useState<Record<string, SourceDraft>>({});
  const read = useRead<{ role: string; items: Source[] }>(root);
  return (
    <Frame heading="Источники вакансий">
      <Link to="/trust/staff">К модерации</Link>
      <Feedback error={read.error} retry={read.refresh} />
      {!read.error && !read.data && <p role="status">Загрузка…</p>}
      {read.data?.items.map((s) => (
        <SourcePanel
          key={s.code}
          source={s}
          admin={read.data?.role === "admin"}
          refresh={read.refresh}
          draft={drafts[s.code] ?? {}}
          change={(value, savedHours) =>
            setDrafts((previous) =>
              savedHours !== undefined && previous[s.code]?.hours !== savedHours
                ? previous
                : {
                    ...previous,
                    [s.code]: { ...previous[s.code], ...value },
                  },
            )
          }
        />
      ))}
    </Frame>
  );
}
