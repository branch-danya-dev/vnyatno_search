import { useEffect } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { lastPath, remember } from "../navigation/history";
import { type Mode, modes, pathFor, type Section, sections } from "../navigation/sections";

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
        <NavLink key={section.slug} end to={pathFor(mode, section)}>
          <span className="nav-icon">
            <section.icon size={21} aria-hidden="true" />
          </span>
          <span>{section.title}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell({ mode, section }: { mode: Mode; section: Section }) {
  useEffect(() => {
    remember(mode, section.slug);
    document.title = `${section.title} · внятно`;
  }, [mode, section]);

  return (
    <>
      <header>
        <span className="brand">внятно</span>
        <ModeSwitch mode={mode} />
      </header>
      <main id="content">
        <h1>{section.title}</h1>
        <section className="empty" aria-label={section.empty}>
          <span className="empty-icon">
            <section.icon size={32} strokeWidth={1.5} aria-hidden="true" />
          </span>
          <h2>{section.empty}</h2>
          <p>{section.description}</p>
        </section>
      </main>
      <BottomNav mode={mode} />
    </>
  );
}
