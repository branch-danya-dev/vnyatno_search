import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { problem } from "../api/private";
import { type Counts, useRead } from "../interaction/model";
import { CandidateLink } from "../interaction/Workspace";
import type { TeamSummary } from "../team/model";
import { Button } from "../ui/FormControls";
import { useOffers } from "./api";
import { Choice } from "./Fields";
import {
  type Action,
  actions,
  allowed,
  day,
  expired,
  type Kind,
  kinds,
  type Offer,
  recordPath,
  type Status,
  statuses,
  statusLabel,
} from "./model";
import { OfferCard } from "./OfferPage";

export function Hiring({ team }: { team: TeamSummary }) {
  const counts = useRead<Counts>(`/api/v1/me/interactions/counts?team_id=${team.id}`);
  const api = useOffers(),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams(),
    key = params.get("status");
  const status = key && Object.hasOwn(statuses, key) ? (key as Status) : "published";
  const [rows, setRows] = useState<Offer[] | null>(null),
    [error, fail] = useState(""),
    [busy, working] = useState(false),
    [creating, choose] = useState(false);
  const pending = useRef(false),
    read = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!api) return;
    read.current?.abort();
    const c = new AbortController();
    read.current = c;
    try {
      const items = await api.list(team.id, c.signal);
      if (!c.signal.aborted) setRows(items);
    } catch (e) {
      if (!c.signal.aborted) fail(problem(e));
    }
  }, [api, team.id]);
  useEffect(() => {
    void load();
    const onFocus = () => {
      if (!document.hidden && !pending.current) void load();
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      read.current?.abort();
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [load]);
  useEffect(() => {
    const deadlines = (rows ?? [])
      .filter((r) => r.status === "published" && !expired(r) && r.expires_at)
      .map((r) => Date.parse(r.expires_at ?? ""));
    if (!deadlines.length) return;
    const timer = window.setTimeout(
      () => void load(),
      Math.min(2147483647, Math.max(1, Math.min(...deadlines) - Date.now() + 100)),
    );
    return () => clearTimeout(timer);
  }, [rows, load]);
  async function run(op: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    working(true);
    fail("");
    try {
      await op();
    } catch (e) {
      fail(problem(e));
      await load();
    } finally {
      pending.current = false;
      working(false);
    }
  }
  function create(kind: Kind) {
    if (api)
      void run(async () => {
        const r = await api.create(team.id, kind);
        navigate(recordPath(r, "edit"));
      });
  }
  function action(r: Offer, a: Action) {
    if (api)
      void run(async () => {
        const next = await api.act(r, a);
        await load();
        setParams({ status: next.status }, { replace: true });
      });
  }
  function remove(r: Offer) {
    if (api && window.confirm("Удалить предложение? Восстановить его будет невозможно."))
      void run(async () => {
        await api.remove(r);
        await load();
      });
  }
  const filtered = rows?.filter((r) => (expired(r) ? "paused" : r.status) === status);
  return (
    <section className="record-workspace" aria-label="Предложения команды">
      {team.status !== "published" && (
        <p>
          {team.status === "archived"
            ? "Команда в архиве. Восстановите и опубликуйте её, чтобы активировать предложения."
            : "Можно сохранять черновики. Для публикации предложения опубликуйте страницу команды."}
        </p>
      )}
      <Link className="button quiet" to="/hire/team">
        Управлять командами
      </Link>
      <div>
        <Button
          type="button"
          className="button primary"
          disabled={busy}
          aria-expanded={creating}
          onClick={() => choose(!creating)}
        >
          Создать предложение
        </Button>
      </div>
      {creating && (
        <fieldset className="record-editor">
          <legend>Тип предложения</legend>
          <div className="record-actions">
            {(Object.keys(kinds) as Kind[]).map((k) => (
              <Button
                type="button"
                className="button outline"
                key={k}
                disabled={busy}
                onClick={() => create(k)}
              >
                {kinds[k]}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      <Choice
        label="Статус предложений"
        value={status}
        options={statuses}
        set={(v) => setParams({ status: v ?? "published" }, { replace: true })}
      />
      {error && (
        <p role="alert">
          {error}{" "}
          <Button
            type="button"
            className="button quiet"
            onClick={() => {
              fail("");
              void load();
            }}
          >
            Обновить
          </Button>
        </p>
      )}
      {!rows && !error && <p role="status">Загрузка предложений…</p>}
      {filtered?.length === 0 && (
        <p>
          {rows?.length
            ? "В этой категории пока нет предложений."
            : "У этой команды пока нет предложений о работе."}
        </p>
      )}
      {filtered?.map((r) => (
        <article key={r.id} className="record-card">
          <OfferCard row={r} />
          <CandidateLink tid={team.id} oid={r.id} counts={counts.data} />
          {counts.error && (
            <Button type="button" className="button quiet" onClick={counts.refresh}>
              Обновить показатели
            </Button>
          )}
          <p>
            {expired(r) ? "Срок истёк" : statusLabel[r.status]} · Публикация: {day(r.published_at)}{" "}
            · Актуально до: {day(r.expires_at)}
          </p>
          <div className="record-actions">
            {r.status !== "archived" && r.status !== "closed" && (
              <Link className="button outline" to={recordPath(r, "edit")}>
                Редактировать
              </Link>
            )}
            <Link className="button quiet" to={recordPath(r, "preview")}>
              Предпросмотр
            </Link>
            {r.status === "published" && !expired(r) && team.status === "published" && (
              <Link className="button quiet" to={`/offers/${r.id}`}>
                Страница предложения
              </Link>
            )}
          </div>
          <div className="record-actions">
            {allowed[r.status].map((a) => (
              <Button
                type="button"
                key={a}
                className="button outline"
                disabled={
                  busy ||
                  (["publish", "renew", "resume"].includes(a) && team.status !== "published")
                }
                onClick={() => action(r, a)}
              >
                {actions[a]}
              </Button>
            ))}
            <Button
              type="button"
              disabled={busy}
              className="button quiet"
              onClick={() => remove(r)}
            >
              Удалить
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
}
