import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { problem } from "../api/private";
import { WriteLink } from "../communication/Inbox";
import { lastPath } from "../navigation/history";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { ReportMenu, TeamTrust } from "../trust/Common";
import { Button } from "../ui/FormControls";
import { useTeams } from "./api";
import type { PageData, Team } from "./model";
import { TeamEditor } from "./TeamEditor";
import { TeamPage } from "./TeamPage";
import "../ui/records.css";

export function TeamRecord({ id, view }: { id: string; view: "edit" | "preview" | "published" }) {
  const api = useTeams(),
    published = view === "published";
  const [row, setRow] = useState<Team | PageData | null>(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The retry button requests a fresh copy.
  useEffect(() => {
    if (!api) return;
    let c = new AbortController();
    function load() {
      if (!api) return;
      c.abort();
      const request = new AbortController();
      c = request;
      setError("");
      if (published) setRow(null);
      (published ? api.page(id, request.signal) : api.read(id, request.signal))
        .then((r) => {
          if (!request.signal.aborted) setRow(r);
        })
        .catch((e) => {
          if (!request.signal.aborted) {
            setRow(null);
            setError(problem(e));
          }
        });
    }
    load();
    const visible = () => {
      if (published && !document.hidden) load();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      c.abort();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [api, id, published, retry]);
  const navigate = useNavigate();
  useTelegramBack(() => navigate("/hire/team"), 3, !published);
  const content = () => {
    if (!api) return <p>Откройте страницу команды через Telegram.</p>;
    if (error)
      return (
        <p role="alert">
          {error}{" "}
          <Button className="button quiet" type="button" onClick={() => setRetry((x) => x + 1)}>
            Повторить
          </Button>
        </p>
      );
    if (!row) return <p role="status">Загрузка команды…</p>;
    if (view === "edit" && "status" in row && row.status !== "archived")
      return <TeamEditor initial={row} />;
    return (
      <div className="record-workspace">
        {!published && (
          <Link className="button quiet" to="/hire/team">
            ← Команды
          </Link>
        )}
        <TeamPage
          row={row}
          id={id}
          published={published}
          revision={"revision" in row ? row.revision : undefined}
        />
        {published && <WriteLink kind="team" id={id} />}
        {published && <TeamTrust id={id} />}
        {!published && "status" in row && row.status !== "archived" && (
          <Link className="button outline" to={`/hire/team/${id}/edit`}>
            Редактировать
          </Link>
        )}
      </div>
    );
  };
  return (
    <>
      {content()}
      {published && <ReportMenu kind="team" id={id} available={!!row && !error && !!api} />}
    </>
  );
}
export function PublishedTeam() {
  const { tid } = useParams(),
    navigate = useNavigate();
  const back = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(lastPath(), { replace: true });
  };
  useTelegramBack(back, 3, true);
  return (
    <div className="scroll-area">
      <main className="team-public">
        <Button type="button" className="button quiet" onClick={back}>
          ← Назад
        </Button>
        {tid && <TeamRecord key={tid} id={tid} view="published" />}
      </main>
    </div>
  );
}
