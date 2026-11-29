import { useEffect } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { lastPath, remember } from "../navigation/history";
import { type Mode, modes, pathFor, type Section, sections } from "../navigation/sections";
import { ProfilePage } from "../profile/ProfilePage";

function ModeSwitch({ mode }: { mode: Mode }) {
  const navigate = useNavigate();
  return (
    <fieldset className="modes" aria-label="Режим использования">
      {(["work", "hire"] as const).map((option) => (
        <button
          type="button"
          key={option}
          aria-pressed={option === mode}
          onClick={() => {
            if (option !== mode) navigate(lastPath(option));
          }}
        >
          {modes[option]}
        </button>
      ))}
    </fieldset>
  );
}

function BottomNav({ mode }: { mode: Mode }) {
  return (
    <nav aria-label="Разделы приложения" className="bottom-nav">
      {sections[mode].map((section) => (
        <NavLink
          key={section.slug}
          end={mode !== "hire" || section.slug !== "my"}
          to={pathFor(mode, section)}
        >
          <span className="nav-icon">
            <section.icon size={21} aria-hidden="true" />
          </span>
          <span>{section.title}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell({
  mode,
  section,
  personalProfile = false,
}: {
  mode: Mode;
  section: Section;
  personalProfile?: boolean;
}) {
  const title = personalProfile ? "Мой профиль" : section.title;
  const isProfile = personalProfile || (mode === "work" && section.slug === "profile");
  useEffect(() => {
    remember(mode, section.slug);
    document.title = `${title} · внятно`;
  }, [mode, section, title]);

  return (
    <>
      <header>
        <span className="brand">внятно</span>
        <ModeSwitch mode={mode} />
      </header>
      <main id="content">
        {personalProfile && (
          <Link className="profile-link" to="/hire/my">
            ← Моё
          </Link>
        )}
        <h1>{title}</h1>
        {mode === "hire" && section.slug === "my" && !personalProfile && (
          <Link className="profile-link" to="/hire/my/profile">
            Мой профиль
          </Link>
        )}
        {isProfile ? (
          <ProfilePage />
        ) : (
          <section className="empty" aria-label={section.empty}>
            <span className="empty-icon">
              <section.icon size={32} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <h2>{section.empty}</h2>
            <p>{section.description}</p>
          </section>
        )}
      </main>
      <BottomNav mode={mode} />
    </>
  );
}
