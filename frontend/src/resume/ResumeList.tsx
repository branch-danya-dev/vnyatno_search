import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "../ui/FormControls";
import { problem, useResumeClient } from "./api";
import { type Action, type Summary, statuses } from "./model";
import "../ui/records.css";

const actions: Record<Action, string> = {
  publish: "Опубликовать",
  unpublish: "Снять с публикации",
  archive: "В архив",
  restore: "Восстановить",
  duplicate: "Дублировать",
};
export function ResumeList() {
  const api = useResumeClient();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Summary[] | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The refresh button explicitly requests another read.
  useEffect(() => {
    if (!api) return;
    const c = new AbortController();
    setError("");
    api
      .list(c.signal)
      .then((r) => {
        if (!c.signal.aborted) setRows(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(problem(e));
      });
    return () => c.abort();
  }, [api, reload]);
  if (!api) return null;
  async function run(row?: Summary, action?: Action | "delete") {
    if (!api || pending.current) return;
    if (
      action === "delete" &&
      !window.confirm("Удалить это резюме вместе с фотографией? Восстановить его будет невозможно.")
    )
      return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (!row) {
        const created = await api.create();
        navigate(`${pathname}/resumes/${created.id}/edit`);
        return;
      }
      if (action === "delete") {
        await api.remove(row);
        setRows((current) => current?.filter((x) => x.id !== row.id) ?? []);
      } else if (action) {
        const changed = await api.action(row, action);
        setRows((current) => [changed, ...(current ?? []).filter((x) => x.id !== changed.id)]);
      }
    } catch (e) {
      setError(problem(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="resume-list" aria-labelledby="resume-title">
      <h2 id="resume-title">Мои резюме</h2>
      {error && (
        <p role="alert">
          {error}{" "}
          <Button className="button quiet" type="button" onClick={() => setReload((x) => x + 1)}>
            Обновить список
          </Button>
        </p>
      )}
      {rows === null && !error && <p role="status">Загрузка резюме…</p>}
      {rows?.length === 0 && <p>У вас пока нет резюме.</p>}
      <Button type="button" disabled={busy} className="button primary" onClick={() => run()}>
        Создать резюме
      </Button>
      {rows?.map((row) => (
        <article key={row.id} className="resume-card">
          <h3>{row.position || "Без названия"}</h3>
          <p>{statuses[row.status]}</p>
          <div className="resume-actions">
            {row.status !== "archived" && (
              <Link className="button outline" to={`${pathname}/resumes/${row.id}/edit`}>
                Редактировать
              </Link>
            )}
            <Link className="button quiet" to={`${pathname}/resumes/${row.id}/preview`}>
              Предпросмотр
            </Link>
            <Link className="button quiet" to={`/profile/resumes/${row.id}/portfolio`}>
              Работы в резюме
            </Link>
          </div>
          <details>
            <summary>Управление</summary>
            <div className="resume-actions">
              {(["publish", "unpublish", "archive", "restore", "duplicate"] as const)
                .filter(
                  (a) =>
                    a === "duplicate" ||
                    (a === "publish" && row.status === "draft") ||
                    (a === "unpublish" && row.status === "published") ||
                    (a === "archive" && row.status !== "archived") ||
                    (a === "restore" && row.status === "archived"),
                )
                .map((a) => (
                  <Button
                    key={a}
                    disabled={busy}
                    className="button outline"
                    type="button"
                    onClick={() => run(row, a)}
                  >
                    {actions[a]}
                  </Button>
                ))}
              <Button
                type="button"
                className="button quiet"
                disabled={busy}
                onClick={() => run(row, "delete")}
              >
                Удалить
              </Button>
            </div>
          </details>
        </article>
      ))}
    </section>
  );
}
