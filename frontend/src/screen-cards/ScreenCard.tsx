import { ArrowRight, Bookmark as BookmarkIcon, BriefcaseBusiness, MapPin } from "lucide-react";
import { useId } from "react";
import { Button } from "../ui/FormControls";

export interface ScreenRecord {
  id: string;
  kind: "job" | "project" | "resume" | "case";
  title: string;
  author: string;
  saved?: boolean;
  source?: string;
  url?: string;
  role?: string;
  stage?: string;
  experience?: string;
  direction?: string;
  pay?: { kind: "cash" | "share" | "unpaid"; value: string; terms: string }[];
  tags?: string[];
  location?: string;
  summary?: string;
  skills?: string[];
  selection?: string;
  reply?: string;
  detail?: string;
  caseCount?: number;
  recent?: string;
  photo?: string;
  logo?: string;
  context?: string;
  contribution?: string;
  outcome?: string;
  status?: string;
  stages?: [string, string][];
  media?: { src: string; alt: string; type: "image" | "video"; poster?: string };
  metric?: { value: string; label: string; note?: string };
}
export function composition(r: ScreenRecord) {
  return r.kind !== "case" ? r.kind : r.media ? "visual" : r.metric ? "analytic" : "text";
}
export const detailPath = (r: ScreenRecord) =>
  "/" +
  (r.source
    ? "external"
    : r.kind === "case"
      ? "portfolio"
      : r.kind === "resume"
        ? "resumes"
        : "offers") +
  "/" +
  r.id;

function Money({ row }: { row: ScreenRecord }) {
  if (!row.pay?.length)
    return row.kind === "job" ? <p className="sc-secondary">Вознаграждение не указано</p> : null;
  return (
    <div className="sc-money">
      {row.pay.map((p) => (
        <div key={p.kind + p.value}>
          <p className={p.kind === "cash" ? "sc-amount" : "sc-alternative"}>{p.value}</p>
          <small>{p.terms}</small>
        </div>
      ))}
    </div>
  );
}
export function CaseMedia({ media }: { media: NonNullable<ScreenRecord["media"]> }) {
  return (
    <figure className="sc-media">
      {media.type === "image" || media.poster ? (
        <img
          loading="lazy"
          decoding="async"
          src={media.type === "image" ? media.src : media.poster}
          alt={media.alt}
        />
      ) : (
        <span>Видео · {media.alt}</span>
      )}
    </figure>
  );
}
export function ScreenCard({
  row: r,
  href,
  active,
  busy,
  mark,
  open,
  enter,
}: {
  row: ScreenRecord;
  href: string;
  active: boolean;
  busy: boolean;
  mark: () => void;
  open: () => void;
  enter: (e: React.MouseEvent) => void;
}) {
  const title = useId(),
    variant = composition(r);
  const isCase = r.kind === "case",
    cv = r.kind === "resume";
  const footer = isCase
    ? [r.stages?.length ? "Этапов: " + r.stages.length : "", r.status].filter(Boolean).join(" · ")
    : cv
      ? r.caseCount
        ? "Профессиональных кейсов: " + r.caseCount
        : ""
      : r.source
        ? ""
        : r.selection;
  return (
    <article className="sc-card" data-variant={variant} aria-labelledby={title}>
      <a
        className="sc-link"
        href={href}
        aria-labelledby={title}
        tabIndex={active ? 0 : -1}
        onClick={(e) => {
          enter(e);
          if (!e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            open();
          }
        }}
      >
        <div className="sc-byline">
          {r.logo && <img className="sc-logo" src={r.logo} alt="" loading="lazy" />}
          <span>{isCase || cv ? r.direction : r.author}</span>
          {r.source && <small>Внешняя вакансия · {r.source}</small>}
          {r.kind === "project" && <small>{["Проект", r.stage].filter(Boolean).join(" · ")}</small>}
        </div>
        <div className="sc-body">
          {variant === "visual" && r.media && <CaseMedia media={r.media} />}
          <div className="sc-title">
            {cv && <p>{r.author}</p>}
            <h2 id={title}>{r.title}</h2>
            {isCase && <small>{[r.author, r.role].filter(Boolean).join(" · ")}</small>}
            {r.kind === "project" && r.role && <p>{r.role}</p>}
          </div>
          {cv && r.photo && (
            <img
              className="sc-photo"
              src={r.photo}
              alt={"Фотография из резюме " + r.author}
              loading="lazy"
            />
          )}
          {r.experience && <p className="sc-experience">{r.experience} опыта</p>}
          {!isCase && <Money row={r} />}
          {variant === "analytic" && r.metric && (
            <div className="sc-metric">
              <p>{r.metric.value}</p>
              <span>{r.metric.label}</span>
              {r.metric.note && <small>{r.metric.note}</small>}
            </div>
          )}
          {variant === "text" ? (
            <dl className="sc-copy">
              {[
                ["Задача", r.context],
                ["Личный вклад", r.contribution],
                ["Результат", r.outcome],
              ].map(
                ([k, v]) =>
                  v && (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ),
              )}
            </dl>
          ) : (
            r.summary && <p className="sc-summary">{r.summary}</p>
          )}
          {cv && r.recent && <p className="sc-secondary sc-extra">{r.recent}</p>}
          {!!r.tags?.length && (
            <p className="sc-conditions">
              <BriefcaseBusiness aria-hidden="true" />
              {r.tags.join(" · ")}
            </p>
          )}
          {r.location && (
            <p className="sc-conditions sc-extra">
              <MapPin aria-hidden="true" />
              {r.location}
            </p>
          )}
          {!!r.skills?.length && <p className="sc-skills">{r.skills.join(" / ")}</p>}
        </div>
        <div className="sc-foot">
          <div>
            {isCase && !!r.stages?.length && (
              <span className="sc-segments" aria-hidden="true">
                {r.stages.slice(0, 8).map(([name, description]) => (
                  <i key={name + description} />
                ))}
              </span>
            )}
            {footer && <p>{footer}</p>}
            {!r.source && r.reply && <small>{r.reply}</small>}
          </div>
          <span className="sc-arrow" aria-hidden="true">
            <span>
              <ArrowRight size={17} />
            </span>
          </span>
        </div>
      </a>
      <Button
        className="sc-bookmark"
        type="button"
        aria-label={r.saved ? "Убрать из избранного" : "Сохранить в избранное"}
        aria-pressed={!!r.saved}
        disabled={busy}
        tabIndex={active ? 0 : -1}
        onClick={(e) => {
          enter(e);
          if (!e.defaultPrevented) mark();
        }}
      >
        <BookmarkIcon size={18} />
      </Button>
    </article>
  );
}
