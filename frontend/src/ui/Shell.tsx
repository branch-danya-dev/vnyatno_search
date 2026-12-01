import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router-dom";
import { Discovery } from "../discovery/Discovery";
import { lastPath, remember } from "../navigation/history";
import { type Mode, modes, pathFor, type Section, sections } from "../navigation/sections";
import { OfferRecord } from "../offer/OfferRecord";
import { Feed } from "../portfolio/Feed";
import { ProfilePage } from "../profile/ProfilePage";
import { ResumeScreen } from "../resume/ResumeScreen";
import { TeamRecord } from "../team/TeamRecord";
import { NewTeam, TeamWorkspace } from "../team/TeamWorkspace";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { AboutDialog } from "./AboutDialog";
import { CatalogControls } from "./CatalogControls";
import { EmptyState } from "./EmptyState";
import { Fluid } from "./Fluid";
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

function SectionNav({ mode, layout }: { mode: Mode; layout: "side" | "bottom" }) {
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
        </NavLink>
      ))}
    </nav>
  );
}

function EditorialRail({ open }: { open: (button: HTMLButtonElement) => void }) {
  return (
    <aside className="editorial-rail">
      <div className="rail-inner">
        <div className="editorial-card">
          <Fluid />
          <p className="editorial-title">
            Притягивается
            <br />
            то, что твоё.
          </p>
          <p>
            Не просто работа.
            <br />
            Люди, идеи и дело,
            <br />
            которое имеет смысл.
          </p>
          <button
            className="button quiet"
            type="button"
            onClick={(event) => open(event.currentTarget)}
          >
            Найти своё <Icon name="arrow" />
          </button>
        </div>
        <div className="principle">
          <p className="eyebrow">НАШ ПРИНЦИП</p>
          <p>
            Зарплата — сразу.
            <br />
            Условия — открыто.
            <br />
            Общение — на равных.
          </p>
          <p className="rail-footer">
            Меньше неопределённости.
            <br />
            Больше внятного.
          </p>
        </div>
      </div>
    </aside>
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
  const isSaved = section.slug === "my" && !personalProfile;
  const choose = (next: Mode) => {
    setDialog("");
    if (next !== mode) navigate(lastPath(next));
  };
  const hasHistory = (window.history.state?.idx ?? 0) > 0;
  useTelegramBack(
    () => {
      if (personalProfile) navigate("/hire/my", { replace: true });
      else if (hasHistory) navigate(-1);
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
            <Link className="brand" aria-label="внятно — главная" to={first}>
              внятно
              <span aria-hidden="true" />
            </Link>
            <span className="header-motto">Возможности притягиваются.</span>
            <div className="header-actions">
              <button
                type="button"
                className="button quiet about-link"
                onClick={(event) => openDialog("О приложении", event.currentTarget)}
              >
                Как это работает <span aria-hidden="true">↗</span>
              </button>
              <Link className="account" aria-label="Открыть личный профиль" to={profilePath}>
                <Icon name="settings" />
              </Link>
            </div>
          </div>
        </header>
        <div className="layout">
          <aside className="left-rail">
            <div className="rail-inner">
              <p className="eyebrow">Твоё пространство</p>
              <SectionNav mode={mode} layout="side" />
              <div className="side-note">
                <strong>Без лишних условностей.</strong>
                <p>
                  Только люди, их дело
                  <br />и понятные условия.
                </p>
                <button
                  type="button"
                  className="button quiet"
                  onClick={(event) => openDialog("О приложении", event.currentTarget)}
                >
                  О проекте ↗
                </button>
              </div>
              <p className="copyright">© внятно, 2026</p>
            </div>
          </aside>
          <main id="content">
            <ModeSwitch mode={mode} choose={choose} />
            <div className="section-content" key={pathname}>
              {personalProfile && !resumeView && (
                <Link className="button quiet return-link" to="/hire/my">
                  ← Моё
                </Link>
              )}
              {!resumeView && !teamView && !offerView && (
                <div className="page-heading">
                  <p className="eyebrow">
                    {section.slug === "feed"
                      ? "Новая работа начинается с ясности"
                      : "Профессиональное пространство"}
                  </p>
                  {!isProfile && <h1>{section.heading ?? title}</h1>}
                </div>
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
              ) : section.slug === "portfolio" ? (
                <Feed />
              ) : section.slug === "specialists" &&
                new URLSearchParams(search).get("view") === "cases" ? (
                <Feed hire />
              ) : section.slug === "feed" || section.slug === "specialists" ? (
                <Discovery catalog={mode === "work" ? "offers" : "resumes"} />
              ) : (
                <>
                  <CatalogControls slug={section.slug} hiring={mode === "hire"} />
                  {isSaved && mode === "hire" && (
                    <Link className="button outline profile-link" to={profilePath}>
                      Мой профиль <Icon name="arrow" />
                    </Link>
                  )}
                  <EmptyState
                    title={isSaved ? "Сохраните то, к чему хочется вернуться" : section.empty}
                    action={
                      isSaved && (
                        <Link className="button outline" to={first}>
                          {mode === "work" ? "К предложениям" : "К специалистам"}{" "}
                          <Icon name="arrow" />
                        </Link>
                      )
                    }
                  >
                    {isSaved ? "Возможности ещё притянутся." : section.description}
                  </EmptyState>
                </>
              )}
            </div>
          </main>
          <EditorialRail open={(button) => openDialog("внятно", button)} />
        </div>
      </div>
      <SectionNav mode={mode} layout="bottom" />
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
