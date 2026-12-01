import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router-dom";
import { Inbox } from "../communication/Inbox";
import { root as commRoot, usePolling } from "../communication/model";
import { Discovery } from "../discovery/Discovery";
import { FavoritesList } from "../favorites/Shelf";
import { useRead } from "../interaction/model";
import { lastPath, remember } from "../navigation/history";
import { type Mode, modes, pathFor, type Section, sections } from "../navigation/sections";
import { OfferRecord } from "../offer/OfferRecord";
import { Feed } from "../portfolio/Feed";
import { ProfilePage } from "../profile/ProfilePage";
import { NoticeBell } from "../recommendations/Notifications";
import { ResumeScreen } from "../resume/ResumeScreen";
import { TeamRecord } from "../team/TeamRecord";
import { NewTeam, TeamWorkspace } from "../team/TeamWorkspace";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { AboutDialog } from "./AboutDialog";
import { Icon } from "./Icon";

function ModeSwitch({ mode, choose }: { mode: Mode; choose: (mode: Mode) => void }) {
  return (
    <fieldset className="modes" data-mode={mode} aria-label="Режим использования">
      {(["work", "hire"] as const).map((option) => (
        <button
          type="button"
          key={option}
          aria-pressed={mode === option}
          onClick={() => choose(option)}
        >
          {modes[option]}
        </button>
      ))}
    </fieldset>
  );
}

function SectionNav({
  mode,
  layout,
  badge,
}: {
  mode: Mode;
  layout: "side" | "bottom";
  badge: number;
}) {
  return (
    <nav className={`section-nav ${layout}-nav`} aria-label="Разделы приложения">
      {sections[mode].map((section) => (
        <NavLink
          key={section.slug}
          end={
            section.slug !== "hiring" &&
            section.slug !== "team" &&
            section.slug !== "profile" &&
            (mode !== "hire" || section.slug !== "my")
          }
          to={pathFor(mode, section)}
        >
          <Icon name={section.icon} />
          <span>{section.title}</span>
          {section.slug === "chats" && badge > 0 && (
            <small role="status" className="comm-count" aria-label={"Новых: " + badge}>
              {badge > 99 ? "99+" : badge}
            </small>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell({
  mode,
  section,
  personalProfile = false,
  resumeView,
  teamView,
  offerView,
}: {
  mode: Mode;
  section: Section;
  personalProfile?: boolean;
  offerView?: "edit" | "preview";
  resumeView?: "edit" | "preview";
  teamView?: "new" | "edit" | "preview";
}) {
  const { tid } = useParams();
  const teamSection = mode === "hire" && (section.slug === "team" || section.slug === "hiring");
  const counts = useRead<{ badge: number }>(commRoot + "/badge/" + mode);
  usePolling(counts.refresh, 15000);
  const badge = counts.data?.badge || 0;
  const title = personalProfile ? "Мой профиль" : section.title;
  const isProfile = personalProfile || (mode === "work" && section.slug === "profile");
  const [dialog, setDialog] = useState("");
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  function openDialog(title: string, trigger: HTMLButtonElement) {
    dialogTrigger.current = trigger;
    setDialog(title);
  }
  const scroller = useRef<HTMLDivElement>(null);
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const first = pathFor(mode, sections[mode][0]);
  const profilePath = mode === "work" ? "/work/profile" : "/hire/my/profile";
  const isSaved = section.slug === "saved" && !personalProfile;
  const choose = (next: Mode) => {
    setDialog("");
    if (next !== mode) navigate(lastPath(next));
  };
  const hasHistory = (window.history.state?.idx ?? 0) > 0;
  useTelegramBack(
    () => {
      if (hasHistory) navigate(-1);
      else if (personalProfile) navigate("/hire/saved", { replace: true });
      else navigate(first, { replace: true });
    },
    1,
    personalProfile || pathname !== first || hasHistory,
  );
  useEffect(() => {
    remember(mode, section.slug);
    document.title = `${resumeView === "edit" ? "Редактор резюме" : resumeView === "preview" ? "Предпросмотр резюме" : title} · внятно`;
  }, [mode, section, title, resumeView]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Each new route starts at the top of its own screen.
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <div className="scroll-area" ref={scroller}>
        <header className="app-header">
          <div className="header-inner">
            <ModeSwitch mode={mode} choose={choose} />
            <div className="header-actions">
              {mode === "hire" && (
                <Link className="header-icon" aria-label="Открыть личный профиль" to={profilePath}>
                  <Icon name="user" />
                </Link>
              )}
              <Link className="header-icon" aria-label="Сохранённое" to={"/" + mode + "/saved"}>
                <Icon name="bookmark" />
              </Link>
              <NoticeBell />
            </div>
          </div>
        </header>
        <div className="layout">
          <aside className="left-rail">
            <div className="rail-inner">
              <SectionNav badge={badge} mode={mode} layout="side" />
              <button
                type="button"
                className="button quiet about-link"
                onClick={(event) => openDialog("О приложении", event.currentTarget)}
              >
                Как это работает
              </button>
            </div>
          </aside>
          <main
            id="content"
            className={
              section.slug === "feed" ||
              section.slug === "portfolio" ||
              section.slug === "specialists"
                ? "catalog-page"
                : undefined
            }
          >
            <div className="section-content" key={pathname}>
              {personalProfile && !resumeView && (
                <Link className="button quiet return-link" to="/hire/saved">
                  ← Сохранённое
                </Link>
              )}
              {!resumeView && !teamView && !offerView && !isProfile && (
                <h1 className="section-title">{title}</h1>
              )}
              {offerView ? (
                <OfferRecord view={offerView} />
              ) : teamView === "new" ? (
                <NewTeam />
              ) : teamView && tid ? (
                <TeamRecord id={tid} view={teamView} />
              ) : teamSection ? (
                <TeamWorkspace hiring={section.slug === "hiring"} />
              ) : resumeView ? (
                <ResumeScreen profile={profilePath} preview={resumeView === "preview"} />
              ) : isProfile ? (
                <ProfilePage title={title} />
              ) : section.slug === "chats" ? (
                <Inbox mode={mode} />
              ) : section.slug === "portfolio" ? (
                <Feed />
              ) : section.slug === "specialists" &&
                new URLSearchParams(search).get("view") === "cases" ? (
                <Feed hire />
              ) : section.slug === "feed" || section.slug === "specialists" ? (
                <Discovery catalog={mode === "work" ? "offers" : "resumes"} />
              ) : (
                <>
                  <FavoritesList mode={mode} />
                  {isSaved && mode === "hire" && (
                    <Link className="button outline profile-link" to={profilePath}>
                      Мой профиль <Icon name="arrow" />
                    </Link>
                  )}
                </>
              )}
            </div>
          </main>
        </div>
      </div>
      <SectionNav badge={badge} mode={mode} layout="bottom" />
      {dialog && (
        <AboutDialog
          trigger={dialogTrigger.current}
          title={dialog}
          close={() => setDialog("")}
          choose={choose}
        />
      )}
    </>
  );
}
