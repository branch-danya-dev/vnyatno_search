import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { problem } from "../api/private";
import { WriteLink } from "../communication/Inbox";
import { Bookmark, useFavoriteMode } from "../favorites/store";
import { StartLink } from "../interaction/Composer";
import { lastPath } from "../navigation/history";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { ReportMenu, TeamTrust } from "../trust/Common";
import { Button } from "../ui/FormControls";
import { useOffers } from "./api";
import { type Offer, type Page, recordPath } from "./model";
import { OfferEditor } from "./OfferEditor";
import { OfferPage } from "./OfferPage";
import "../ui/records.css";

export function OfferRecord({ view }: { view: "edit" | "preview" | "public" }) {
  const { tid, oid } = useParams(),
    navigate = useNavigate(),
    api = useOffers();
  const [row, setRow] = useState<Offer | Page | null>(null),
    [error, fail] = useState(""),
    [attempt, retry] = useState(0);
  const mode = useFavoriteMode();
  const privateView = view !== "public";
  // biome-ignore lint/correctness/useExhaustiveDependencies: Explicit retry reloads the record.
  useEffect(() => {
    if (!api || !oid || (!tid && privateView)) return;
    let request = new AbortController();
    const read = () => {
      request.abort();
      const c = new AbortController();
      request = c;
      setRow(null);
      fail("");
      const op = privateView ? api.read(tid ?? "", oid, c.signal) : api.page(oid, c.signal);
      op.then((value) => {
        if (!c.signal.aborted) setRow(value);
      }).catch((e) => {
        if (!c.signal.aborted) fail(problem(e));
      });
    };
    read();
    const visible = () => {
      if (!privateView && !document.hidden) read();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      request.abort();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [tid, oid, api, privateView, attempt]);
  useEffect(() => {
    if (privateView || !row?.expires_at) return;
    let timer = 0;
    const watch = () => {
      const remaining = Date.parse(row.expires_at ?? "") - Date.now();
      if (remaining <= 0) {
        setRow(null);
        fail("Срок актуальности предложения истёк.");
      } else timer = window.setTimeout(watch, Math.min(2147483647, remaining));
    };
    watch();
    return () => clearTimeout(timer);
  }, [privateView, row]);
  const back = () => {
    if (privateView) navigate("/hire/hiring");
    else if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(lastPath(), { replace: true });
  };
  useTelegramBack(back, 3, true);
  const owner = privateView && row && "revision" in row ? row : null;
  const content = !api ? (
    <p>Откройте предложение через Telegram.</p>
  ) : error ? (
    <p role="alert">
      {error}{" "}
      <Button className="button quiet" type="button" onClick={() => retry((x) => x + 1)}>
        Обновить
      </Button>
    </p>
  ) : !row ? (
    <p role="status">Загрузка предложения…</p>
  ) : view === "edit" && owner && !["archived", "closed"].includes(owner.status) ? (
    <OfferEditor initial={owner} />
  ) : (
    <>
      {privateView && (
        <Link className="button quiet" to={`/hire/hiring?status=${owner?.status ?? "draft"}`}>
          ← Найм
        </Link>
      )}
      <OfferPage row={row} teamPublished={!privateView || owner?.team_status === "published"} />
      {!privateView && oid && mode === "work" && <Bookmark mode="work" kind="offer" id={oid} />}
      {!privateView && oid && (
        <>
          <TeamTrust id={row.team_id} compact />
        </>
      )}
      {!privateView && oid && <WriteLink kind="offer" id={oid} mode={mode} />}
      {!privateView && oid && <StartLink id={oid} apply />}
      {owner && !["archived", "closed"].includes(owner.status) && (
        <Link className="button outline" to={recordPath(owner, "edit")}>
          Редактировать
        </Link>
      )}
    </>
  );
  return privateView ? (
    <div className="record-workspace">{content}</div>
  ) : (
    <div className="scroll-area">
      <main className="team-public">
        <Button className="button quiet" type="button" onClick={back}>
          ← Назад
        </Button>
        {content}
        {oid && <ReportMenu kind="offer" id={oid} available={!!row && !error && !!api} />}
      </main>
    </div>
  );
}
