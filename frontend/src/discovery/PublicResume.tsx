import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { problem, usePrivateRequest } from "../api/private";
import { WriteLink } from "../communication/Inbox";
import { Bookmark, useFavoriteMode } from "../favorites/store";
import { StartLink } from "../interaction/Composer";
import { Collection } from "../portfolio/Views";
import { Preview, type ResumePage } from "../resume/Preview";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { ReportMenu } from "../trust/Common";
import { Button } from "../ui/FormControls";
export function PublicResume() {
  const mode = useFavoriteMode();
  const { rid } = useParams(),
    navigate = useNavigate(),
    request = usePrivateRequest();
  const [row, set] = useState<ResumePage | null>(null),
    [error, fail] = useState(""),
    [attempt, retry] = useState(0);
  const [portfolio, showPortfolio] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Explicit retry rechecks visibility.
  useEffect(() => {
    if (!request || !rid) return;
    let c = new AbortController();
    function read() {
      c.abort();
      set(null);
      fail("");
      if (document.hidden) return;
      const next = new AbortController();
      c = next;
      request?.(`/api/v1/resumes/${rid}`, { signal: c.signal })
        .then((v) => {
          if (!next.signal.aborted) set(v);
        })
        .catch((e) => {
          if (!next.signal.aborted) fail(problem(e));
        });
    }
    read();
    document.addEventListener("visibilitychange", read);
    return () => {
      c.abort();
      document.removeEventListener("visibilitychange", read);
    };
  }, [request, rid, attempt]);
  const back = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate("/hire/specialists", { replace: true });
  };
  useTelegramBack(back, 3, true);
  return (
    <div className="scroll-area">
      <main className="team-public">
        <Button className="button quiet" type="button" onClick={back}>
          ← Назад
        </Button>
        {!request ? (
          <p>Откройте резюме через Telegram.</p>
        ) : error ? (
          <div role="alert">
            {error}{" "}
            <Button type="button" className="button quiet" onClick={() => retry((x) => x + 1)}>
              Обновить
            </Button>
          </div>
        ) : row ? (
          <>
            <div className="record-actions">
              <Button
                type="button"
                className="button outline"
                aria-pressed={!portfolio}
                onClick={() => showPortfolio(false)}
              >
                Резюме
              </Button>
              <Button
                type="button"
                className="button outline"
                aria-pressed={portfolio}
                onClick={() => showPortfolio(true)}
              >
                Портфолио
              </Button>
            </div>
            {portfolio ? (
              <Collection mode={mode} key={rid} path={`/api/v1/resumes/${rid}/portfolio`} />
            ) : (
              <Preview row={row} published />
            )}
            {rid && mode === "hire" && <Bookmark mode={mode} kind="resume" id={rid} />}
            {rid && <WriteLink kind="resume" id={rid} mode={mode} />}
            {rid && <StartLink id={rid} apply={false} />}
          </>
        ) : (
          <p role="status">Загрузка резюме…</p>
        )}
        {rid && <ReportMenu kind="resume" id={rid} available={!!row && !error && !!request} />}
      </main>
    </div>
  );
}
