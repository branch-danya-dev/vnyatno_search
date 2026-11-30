import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { problem } from "../api/private";
import { PrivateImage } from "../ui/PrivateImage";
import { useDraftGuard } from "../ui/useDraftGuard";
import { teamUrl, useTeams } from "./api";
import { type Action, kinds, statuses, type Workspace } from "./model";
import "../ui/records.css";

export function TeamWorkspace({ hiring = false }: { hiring?: boolean }) {
  const api = useTeams();
  const [state, setState] = useState<Workspace | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const pending = useRef(false),
    read = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!api || pending.current) return;
    read.current?.abort();
    const c = new AbortController();
    read.current = c;
    try {
      const fresh = await api.list(c.signal);
      if (!c.signal.aborted) {
        setState(fresh);
        setError("");
      }
    } catch (e) {
      if (!c.signal.aborted) setError(problem(e));
    }
  }, [api]);
  useEffect(() => {
    void load();
    const visible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      read.current?.abort();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [load]);
  const current = state?.teams.find((t) => t.id === state.active_id);
  async function run(operation: () => Promise<Workspace>) {
    if (!api || pending.current) return;
    pending.current = true;
    setBusy(true);
    read.current?.abort();
    setError("");
    try {
      setState(await operation());
    } catch (e) {
      const reason = problem(e);
      try {
        setState(await api.list());
      } catch {
        setState(null);
      }
      setError(reason);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function change(action: Action) {
    if (!api || !current) return;
    void run(async () => {
      await api.action(current, action);
      return api.list();
    });
  }
  const create = (
    <Link to="/hire/team/new" className="button primary">
      Создать команду
    </Link>
  );
  if (!api) return <p>Откройте приложение через Telegram, чтобы управлять командами.</p>;
  return (
    <section className="record-workspace">
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="button quiet" type="button" onClick={load}>
            Обновить
          </button>
        </p>
      )}
      {!state && !error && <p role="status">Загрузка команд…</p>}
      {state && !current && (
        <>
          <h2>{hiring ? "Для найма нужна команда" : "У вас пока нет команд"}</h2>
          <p>Создайте организацию, стартап или независимый проект.</p>
          <div>{create}</div>
        </>
      )}
      {state && current && (
        <>
          <label className="record-field">
            <span id="active-team-label">Активная команда</span>
            <select
              aria-labelledby="active-team-label"
              value={current.id}
              disabled={busy}
              onChange={(e) => {
                const id = e.target.value;
                void run(() => api.select(id));
              }}
            >
              {state.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name || kinds[t.kind] + " без названия"}
                  {t.status === "archived" ? " · В архиве" : ""}
                </option>
              ))}
            </select>
          </label>
          <article className="record-card">
            <PrivateImage
              url={current.has_logo ? teamUrl(current.id) + "/logo" : null}
              revision={current.revision}
              alt="Логотип команды"
            />
            <h2>{current.name || "Команда без названия"}</h2>
            <p>
              {kinds[current.kind]} · {statuses[current.status]}
            </p>
            {hiring ? (
              <>
                <p>
                  {current.status === "archived"
                    ? "Команда в архиве. Для найма выберите действующую команду."
                    : "У этой команды пока нет предложений о работе."}
                </p>
                <Link className="button outline" to="/hire/team">
                  Управлять командами
                </Link>
              </>
            ) : (
              <>
                {current.brief && <p>{current.brief}</p>}
                <div className="record-actions">
                  {current.status !== "archived" && (
                    <Link className="button outline" to={`/hire/team/${current.id}/edit`}>
                      Редактировать
                    </Link>
                  )}
                  <Link className="button quiet" to={`/hire/team/${current.id}/preview`}>
                    Предпросмотр
                  </Link>
                  {current.status === "published" && (
                    <Link className="button quiet" to={`/teams/${current.id}`}>
                      Открыть опубликованную страницу
                    </Link>
                  )}
                </div>
                <div className="record-actions">
                  {current.status === "draft" && (
                    <button
                      className="button primary"
                      disabled={busy}
                      type="button"
                      onClick={() => change("publish")}
                    >
                      Опубликовать
                    </button>
                  )}
                  {current.status === "published" && (
                    <button
                      className="button outline"
                      disabled={busy}
                      type="button"
                      onClick={() => change("unpublish")}
                    >
                      Снять с публикации
                    </button>
                  )}
                  {current.status === "archived" ? (
                    <button
                      className="button outline"
                      disabled={busy}
                      type="button"
                      onClick={() => change("restore")}
                    >
                      Восстановить
                    </button>
                  ) : (
                    <button
                      className="button quiet"
                      disabled={busy}
                      type="button"
                      onClick={() => change("archive")}
                    >
                      В архив
                    </button>
                  )}
                  <button
                    className="button quiet"
                    disabled={busy}
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Удалить команду вместе с логотипом? Восстановить её будет невозможно.",
                        )
                      )
                        void run(() => api.remove(current));
                    }}
                  >
                    Удалить
                  </button>
                </div>
              </>
            )}
          </article>
          {!hiring && (
            <div>
              <Link to="/hire/team/new" className="button outline">
                Создать ещё команду
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function NewTeam() {
  const api = useTeams(),
    navigate = useNavigate();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef(false);
  const allow = useDraftGuard(false, pending);
  async function create(kind: keyof typeof kinds) {
    if (!api || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const t = await api.create(kind);
      allow.current = true;
      navigate(`/hire/team/${t.id}/edit`, { replace: true });
    } catch (e) {
      setError(problem(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="record-workspace">
      <Link className="button quiet" to="/hire/team">
        ← Команды
      </Link>
      <h1>Создать команду</h1>
      <fieldset className="record-editor">
        <legend>Тип команды</legend>
        <div className="record-actions">
          {(Object.keys(kinds) as (keyof typeof kinds)[]).map((k) => (
            <button
              key={k}
              className="button outline"
              disabled={!api || busy}
              type="button"
              onClick={() => create(k)}
            >
              {kinds[k]}
            </button>
          ))}
        </div>
      </fieldset>
      {!api && <p>Откройте приложение через Telegram.</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
