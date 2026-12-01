import { BookmarkPlus, Folders } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { TransitionNotice } from "../billing/Links";
import { ResumeCard, type ResumeHit } from "../discovery/Discovery";
import { FilterPanel } from "../discovery/FilterPanel";
import { type Context, type Filters, normalize } from "../discovery/filters";
import { json, useRead, useSubmit } from "../interaction/model";
import type { OfferHit } from "../offer/model";
import { OfferCard } from "../offer/OfferPage";
import { Feedback, Frame } from "../trust/Common";

type Mode = "work" | "hire";
interface Draft {
  name: string;
  mode: Mode;
  filters: Filters;
  source: string | null;
  active: boolean;
  notify: boolean;
}
interface Row extends Draft {
  id: string;
  resume_id: string | null;
  offer_id: string | null;
}
const base = "/api/v1/me/searches";
type Choice = { id: string; title: string };
export function SavedControls({
  mode,
  q,
  tab,
  source,
  personalKind,
  filters,
  restore,
  validate,
}: {
  mode: Mode;
  q: string;
  tab: string;
  source: string | null;
  personalKind?: string;
  filters: Filters;
  restore: (context: Partial<Context>) => void;
  validate: () => boolean;
}) {
  const [list, show] = useState(false),
    [page, setPage] = useState(1);
  const rows = useRead<Row[]>(list ? base + "?mode=" + mode + "&page=" + page : null);
  const nav = useNavigate();
  const kind = mode === "work" ? (tab === "personal" ? personalKind : tab) : undefined;
  function select(row: Row) {
    const { q = "", kind, ...rest } = row.filters;
    const source = row.resume_id || row.offer_id || null;
    const typedKind = kind === "job" || kind === "project" ? kind : undefined;
    const tab = source ? "personal" : mode === "work" ? typedKind || "personal" : "all";
    restore({
      tab,
      q: String(q),
      source: source || "",
      personalKind: source ? typedKind : undefined,
      filters: normalize(
        mode === "work" ? "offers" : "resumes",
        typedKind || tab,
        Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])),
      ),
    });
  }
  return (
    <div className="saved-filters">
      <div className="saved-tools">
        <button
          className="button quiet"
          type="button"
          onClick={() => {
            if (validate())
              nav("/searches/new", {
                state: {
                  mode,
                  source,
                  filters: {
                    ...filters,
                    ...(q.trim() ? { q: q.trim() } : {}),
                    ...(kind ? { kind } : {}),
                  },
                },
              });
          }}
        >
          <BookmarkPlus size={16} aria-hidden="true" />
          Сохранить фильтры
        </button>
        <button
          className="button quiet"
          type="button"
          aria-expanded={list}
          onClick={() => show(!list)}
        >
          <Folders size={16} aria-hidden="true" />
          Мои фильтры
        </button>
      </div>
      {list && (
        <div className="saved-options">
          <Feedback error={rows.error} retry={rows.refresh} />
          {rows.data?.map((row) => (
            <button
              type="button"
              className="button outline"
              key={row.id}
              onClick={() => select(row)}
            >
              {row.name}
            </button>
          ))}
          {rows.data?.length === 0 && <p>Сохранённых фильтров пока нет.</p>}
          <Pages page={page} next={rows.data?.length === 30} set={setPage} />
          <Link to="/searches">Управление фильтрами и мониторингом</Link>
        </div>
      )}
    </div>
  );
}
export function SearchList() {
  const [page, setPage] = useState(1);
  const r = useRead<Row[]>(base + "?page=" + page);
  return (
    <Frame heading="Мои фильтры">
      <TransitionNotice />
      <Feedback error={r.error} retry={r.refresh} />
      {r.data?.length === 0 && <p>Сохранённых фильтров пока нет.</p>}
      {r.data?.map((s) => (
        <article className="record-card" key={s.id}>
          <h2>{s.name}</h2>
          <p>
            {s.mode === "work" ? "Поиск работы" : "Поиск специалистов"} ·{" "}
            {s.active ? "Мониторинг включён" : "На паузе"}
          </p>
          <Link to={"/searches/" + s.id + "/results"}>Открыть результаты</Link>
          {" · "}
          <Link to={"/searches/" + s.id + "/edit"}>Настроить</Link>
        </article>
      ))}
      <Pages page={page} next={r.data?.length === 30} set={setPage} />
    </Frame>
  );
}
export function Pages({
  page,
  next,
  set,
}: {
  page: number;
  next: boolean;
  set: (n: number) => void;
}) {
  return page > 1 || next ? (
    <div className="record-actions">
      <button type="button" disabled={page === 1} onClick={() => set(page - 1)}>
        Предыдущая
      </button>
      <span>Страница {page}</span>
      <button type="button" disabled={!next} onClick={() => set(page + 1)}>
        Следующая
      </button>
    </div>
  ) : null;
}
export function SearchEdit() {
  const { sid } = useParams(),
    loc = useLocation();
  const account = useAccount()?.session.account_id;
  const r = useRead<Row>(sid ? base + "/" + sid : null);
  const initial = sid ? r.data : loc.state;
  const raw = initial ?? {};
  return (
    <Editor
      key={account + ":" + (sid || "new")}
      sid={sid}
      error={r.error}
      retry={r.refresh}
      first={
        sid && !initial
          ? undefined
          : {
              name: raw.name ?? "",
              mode: raw.mode === "hire" ? "hire" : "work",
              filters: Object.fromEntries(
                Object.entries(raw.filters ?? {}).map(([k, v]) => [k, String(v)]),
              ),
              source: raw.source ?? raw.resume_id ?? raw.offer_id ?? null,
              active: raw.active ?? false,
              notify: raw.notify ?? false,
            }
      }
    />
  );
}
function Editor({
  first,
  sid,
  error,
  retry,
}: {
  first?: Draft;
  sid?: string;
  error?: string;
  retry: () => void;
}) {
  const [changes, set] = useState<Partial<Draft>>({}),
    [panel, show] = useState(false),
    [remove, confirm] = useState(false);
  const r = useRead<{ resumes: Choice[]; offers: Choice[] }>("/api/v1/discovery/sources"),
    nav = useNavigate(),
    op = useSubmit();
  if (!first)
    return (
      <Frame heading="Сохранённый поиск">
        <Feedback error={error} retry={retry} />
      </Frame>
    );
  const draft = { ...first, ...changes };
  const patch = (p: Partial<Draft>) => set((previous) => ({ ...previous, ...p }));
  const catalog = draft.mode === "work" ? "offers" : "resumes";
  const { q = "", kind, ...rest } = draft.filters;
  return (
    <Frame heading={sid ? "Настроить фильтр" : "Сохранить фильтры"}>
      <form
        className="record-fields"
        onSubmit={(e) => {
          e.preventDefault();
          void op.run(async () => {
            if (!r.request) return;
            await r.request(sid ? base + "/" + sid : base, json(sid ? "PUT" : "POST", draft));
            nav("/searches");
          });
        }}
      >
        <label>
          Название поиска
          <input
            required
            maxLength={100}
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label>
          Поисковый запрос
          <input
            maxLength={160}
            value={q}
            onChange={(e) => patch({ filters: { ...draft.filters, q: e.target.value } })}
          />
        </label>
        <label>
          {draft.mode === "work" ? "Основа подборки · резюме" : "Основа подборки · предложение"}
          <select
            value={draft.source ?? ""}
            onChange={(e) => patch({ source: e.target.value || null })}
          >
            <option value="">Только мои условия</option>
            {(draft.mode === "work" ? r.data?.resumes : r.data?.offers)?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title || "Без названия"}
              </option>
            ))}
          </select>
        </label>
        {draft.mode === "work" && (
          <label>
            Вид предложения
            <select
              value={kind || ""}
              onChange={(e) => {
                const f = { ...draft.filters };
                if (e.target.value) f.kind = e.target.value;
                else delete f.kind;
                patch({ filters: f });
              }}
            >
              <option value="">Все предложения</option>
              <option value="job">Работа</option>
              <option value="project">Проекты</option>
            </select>
          </label>
        )}
        <button type="button" className="button outline" onClick={() => show(true)}>
          Условия поиска · {Object.keys(rest).length}
        </button>
        <label>
          <input
            type="checkbox"
            checked={draft.active}
            onChange={(e) => patch({ active: e.target.checked })}
          />{" "}
          {draft.mode === "work" ? "Следить за новыми вакансиями" : "Следить за новыми резюме"}
        </label>
        {draft.active && (
          <>
            <label>
              <input
                type="checkbox"
                checked={draft.notify}
                onChange={(e) => patch({ notify: e.target.checked })}
              />{" "}
              Уведомлять о новых совпадениях
            </label>
            {draft.notify && <Link to="/notification-settings">Частота и каналы доставки</Link>}
          </>
        )}
        <Feedback error={op.error || r.error} />
        <button className="button" disabled={op.busy} type="submit">
          Сохранить
        </button>
      </form>
      {sid &&
        (remove ? (
          <button
            type="button"
            onClick={() =>
              void op.run(async () => {
                await r.request?.(base + "/" + sid, { method: "DELETE" });
                nav("/searches");
              })
            }
          >
            Подтвердить удаление
          </button>
        ) : (
          <button type="button" className="button quiet" onClick={() => confirm(true)}>
            Удалить поиск
          </button>
        ))}
      {panel && (
        <FilterPanel
          catalog={catalog}
          tab={kind || "personal"}
          initial={rest}
          close={() => show(false)}
          apply={(f) => {
            patch({ filters: { ...f, ...(q ? { q } : {}), ...(kind ? { kind } : {}) } });
            show(false);
          }}
        />
      )}
    </Frame>
  );
}
export function SearchResults() {
  const { sid } = useParams(),
    [page, set] = useState(1);
  const s = useRead<Row>(base + "/" + sid),
    r = useRead<{
      items: ((OfferHit | ResumeHit) & { reasons?: string[] })[];
      size: number;
      total: number;
    }>(base + "/" + sid + "/results?page=" + page);
  return (
    <Frame heading={s.data?.name || "Результаты поиска"}>
      <Link to={"/searches/" + sid + "/edit"}>Настроить условия</Link>
      <Feedback error={r.error} retry={r.refresh} />
      {r.data && <p>Найдено: {r.data.total}</p>}
      {r.data?.items.map((i) => (
        <article key={i.id} className="record-card">
          <Link
            to={
              "/" +
              ("kind" in i ? (i.external_source ? "external" : "offers") : "resumes") +
              "/" +
              i.id
            }
          >
            {"kind" in i ? <OfferCard row={i} /> : <ResumeCard row={i} />}
          </Link>
          {!!i.reasons?.length && <p>{i.reasons.join(" · ")}</p>}
        </article>
      ))}
      <Pages page={page} next={!!r.data && page * r.data.size < r.data.total} set={set} />
    </Frame>
  );
}
