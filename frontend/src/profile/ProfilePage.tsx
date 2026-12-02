import {
  ArrowLeft,
  ArrowRight,
  GalleryHorizontalEnd,
  Layers2,
  List,
  Settings2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { problem, usePrivateRequest } from "../api/private";
import { useAccount } from "../api/session";
import { ResumeReturn } from "../interaction/Composer";
import { type Counts, useRead } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { BottomSheet } from "../ui/BottomSheet";
import { EmptyState } from "../ui/EmptyState";
import { Button } from "../ui/FormControls";
import { AccountSettings } from "./AccountSettings";
import { AddCase, CaseLibrary } from "./CaseLibrary";
import { type Overview, ResumeCollection } from "./ResumeCollection";
import "./profile.css";
import "./cards.css";

interface Position {
  resume: string;
  work: string;
  resumeList: boolean;
  caseList: boolean;
}
function load(key: string): Position {
  const fallback = { resume: "", work: "", resumeList: false, caseList: false };
  try {
    return { ...fallback, ...JSON.parse(sessionStorage.getItem(key) || "{}") };
  } catch {
    return fallback;
  }
}
export function ProfilePage({ title }: { title: string }) {
  const account = useAccount();
  return account ? (
    <Workspace
      key={account.session.account_id + ":" + title}
      owner={account.session.account_id}
      name={account.session.participant.display_name}
      title={title}
    />
  ) : (
    <>
      <h1>{title}</h1>
      <EmptyState title="Откройте профиль в Telegram">
        Отправьте боту /start и откройте приложение из личного чата.
      </EmptyState>
    </>
  );
}
function Workspace({ owner, name, title }: { owner: string; name: string; title: string }) {
  const [params, setParams] = useSearchParams(),
    loc = useLocation(),
    nav = useNavigate();
  const cases = params.get("cases") === "1",
    key = "vnyatno:profile-cards:" + owner + ":" + loc.pathname;
  const [pos, setPos] = useState(() => load(key)),
    [settings, setSettings] = useState(false);
  const [data, setData] = useState<Overview | null>(null),
    [error, setError] = useState(""),
    [tick, setTick] = useState(0);
  const request = usePrivateRequest(),
    counts = useRead<Counts>("/api/v1/me/interactions/counts");
  const frame = useRef<HTMLDivElement>(null),
    casesTitle = useRef<HTMLHeadingElement>(null),
    resumeTitle = useRef<HTMLHeadingElement>(null);
  const previous = useRef(cases),
    changing = useRef<boolean | null>(null);
  const position = useRef(pos);
  function update(patch: Partial<Position>) {
    const next = { ...position.current, ...patch };
    position.current = next;
    setPos(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {}
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: A mutation or explicit retry revalidates the collection.
  useEffect(() => {
    if (!request) return;
    const ctl = new AbortController();
    setError("");
    request("/api/v1/me/resumes/collection", { signal: ctl.signal })
      .then((d) => {
        if (!ctl.signal.aborted) {
          setData(d);
          const current = position.current;
          const resume = d.resumes.some((r: { id: string }) => r.id === current.resume)
            ? current.resume
            : (d.resumes[0]?.id ?? "");
          const work = d.case_ids.includes(current.work) ? current.work : (d.case_ids[0] ?? "");
          if (resume !== current.resume || work !== current.work) update({ resume, work });
        }
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(problem(e));
      });
    return () => ctl.abort();
  }, [request, tick]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) setTick((t) => t + 1);
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  function section(show: boolean) {
    if (show === cases || changing.current === show) return;
    changing.current = show;
    if (!show && loc.state?.profileParent) {
      nav(-1);
      return;
    }
    const next = new URLSearchParams(params);
    if (show) next.set("cases", "1");
    else next.delete("cases");
    setParams(next, { replace: !show, state: show ? { profileParent: true } : null });
  }
  useTelegramBack(() => section(false), 3, cases);
  useLayoutEffect(() => {
    changing.current = null;
    if (previous.current === cases) return;
    previous.current = cases;
    const id = window.setTimeout(
      () => (cases ? casesTitle : resumeTitle).current?.focus({ preventScroll: true }),
      matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 245,
    );
    return () => clearTimeout(id);
  }, [cases]);
  useLayoutEffect(() => {
    const el = frame.current,
      scroller = el?.closest<HTMLElement>(".scroll-area"),
      head = scroller?.querySelector("header");
    if (!el || !scroller || !head) return;
    const measure = () =>
      el.style.setProperty(
        "--pc-height",
        Math.max(
          180,
          scroller.getBoundingClientRect().bottom -
            el.getBoundingClientRect().top -
            6 +
            scroller.scrollTop,
        ) + "px",
      );
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(head);
    measure();
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, []);
  const ids = data?.case_ids || [];
  return (
    <div ref={frame} className="pc-workspace" data-library={cases}>
      <div className="pc-pane pc-home" inert={cases} aria-hidden={cases}>
        <header className="pc-bar">
          <h1 tabIndex={-1} ref={resumeTitle}>
            {title}
          </h1>
          <Link
            to="/work/profile/interactions"
            className="pc-text-btn"
            aria-label="Отклики и приглашения"
          >
            Отклики{" "}
            {!!counts.data?.unread && <span className="pc-count">{counts.data.unread}</span>}
          </Link>
          {data && data.resumes.length > 1 && (
            <Button
              type="button"
              className="pc-icon"
              aria-label={pos.resumeList ? "Карточки резюме" : "Список резюме"}
              onClick={() => update({ resumeList: !pos.resumeList })}
            >
              {pos.resumeList ? <GalleryHorizontalEnd /> : <List />}
            </Button>
          )}
          <Button
            type="button"
            className="pc-icon"
            aria-label="Настройки аккаунта"
            onClick={() => setSettings(true)}
          >
            <Settings2 />
          </Button>
        </header>
        <ResumeReturn />
        {error && (
          <p role="alert">
            {name} · {error}{" "}
            <Button type="button" onClick={() => setTick((n) => n + 1)}>
              Повторить
            </Button>
          </p>
        )}
        {data ? (
          <ResumeCollection
            data={data}
            name={name}
            selected={pos.resume}
            select={(resume) => update({ resume })}
            list={pos.resumeList}
            setList={(resumeList) => update({ resumeList })}
            refresh={() => setTick((n) => n + 1)}
          />
        ) : (
          !error && <p role="status">{name} · Загрузка профиля…</p>
        )}
        <Button type="button" className="pc-library-link" onClick={() => section(true)}>
          <Layers2 />
          <span>Кейсы</span>
          <small>{data ? ids.length : ""}</small>
          <span className="pc-icon">
            <ArrowRight />
          </span>
        </Button>
      </div>
      <div className="pc-pane pc-library" inert={!cases} aria-hidden={!cases}>
        <header className="pc-bar">
          <Button
            type="button"
            className="pc-icon"
            aria-label="Назад в профиль"
            onClick={() => section(false)}
          >
            <ArrowLeft />
          </Button>
          <h1 tabIndex={-1} ref={casesTitle}>
            Кейсы {data && <small>{ids.length}</small>}
          </h1>
          {ids.length > 0 && (
            <Button
              type="button"
              className="pc-icon"
              aria-label={pos.caseList ? "Карточки кейсов" : "Список кейсов"}
              onClick={() => update({ caseList: !pos.caseList })}
            >
              {pos.caseList ? <GalleryHorizontalEnd /> : <List />}
            </Button>
          )}
          <AddCase select={(work) => update({ work })} />
        </header>
        {error && (
          <p role="alert">
            {error}{" "}
            <Button type="button" onClick={() => setTick((n) => n + 1)}>
              Повторить
            </Button>
          </p>
        )}
        <CaseLibrary
          ids={ids}
          selected={pos.work}
          select={(work) => update({ work })}
          list={pos.caseList}
          setList={(caseList) => update({ caseList })}
          active={cases}
          ready={!!data}
        />
      </div>
      {settings && (
        <BottomSheet title="Настройки аккаунта" close={() => setSettings(false)}>
          <div className="pc-menu">
            <AccountSettings />
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
