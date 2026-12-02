import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { problem, usePrivateRequest } from "../api/private";
import { WriteLink } from "../communication/Inbox";
import { Bookmark, useFavoriteMode } from "../favorites/store";
import { useRead } from "../interaction/model";
import type { Mode } from "../navigation/sections";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { ReportMenu } from "../trust/Common";
import { Button } from "../ui/FormControls";
import {
  type Block,
  type Case,
  type Data,
  date,
  type Entry,
  type Page,
  publicPath,
  states,
  statuses,
} from "./model";

export function Binary({ url, alt, video = false }: { url: string; alt: string; video?: boolean }) {
  const request = usePrivateRequest(),
    [file, set] = useState<{ url: string; src: string } | null>(null),
    [error, fail] = useState("");
  useEffect(() => {
    if (!request) return;
    const c = new AbortController();
    let src = "";
    fail("");
    request(url, { signal: c.signal }, true)
      .then((blob) => {
        if (!c.signal.aborted) {
          src = URL.createObjectURL(blob);
          set({ url, src });
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(problem(e));
      });
    return () => {
      c.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [url, request]);
  if (error) return <p role="alert">{error}</p>;
  if (file?.url !== url) return <small>Загрузка материала…</small>;
  return video ? (
    <video aria-label={alt} controls preload="metadata" playsInline src={file.src}>
      <track kind="captions" />
    </video>
  ) : (
    <img src={file.src} alt={alt} />
  );
}
function Photo({
  cid,
  aid,
  caption,
  interactive = true,
}: {
  cid: string;
  aid: string;
  caption: string;
  interactive?: boolean;
}) {
  const url = publicPath + "/" + cid + "/media/" + aid;
  const [view, setView] = useState(false),
    [visible, mark] = useState(false),
    anchor = useRef<HTMLSpanElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  useTelegramBack(() => setView(false), 4, view);
  useEffect(() => {
    if (!anchor.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          mark(true);
          obs.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(anchor.current);
    return () => obs.disconnect();
  }, []);
  useEffect(() => {
    if (view) dialog.current?.showModal();
  }, [view]);
  const image = visible ? <Binary url={url + "?thumb=true"} alt={caption} /> : null;
  return (
    <span className="case-picture" ref={anchor}>
      {interactive ? (
        <Button
          type="button"
          className="case-image-button"
          aria-label={"Открыть изображение · " + caption}
          onClick={() => setView(true)}
        >
          {image}
        </Button>
      ) : (
        image
      )}
      {view && (
        <dialog className="case-viewer" ref={dialog} onClose={() => setView(false)}>
          <Button type="button" className="button outline" onClick={() => dialog.current?.close()}>
            Закрыть
          </Button>
          <Binary url={url} alt={caption} />
        </dialog>
      )}
    </span>
  );
}
function webLink(value?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}
function Movie({ cid, b }: { cid: string; b: Block }) {
  const [load, set] = useState(false);
  if (webLink(b.url))
    return (
      <a href={b.url} target="_blank" rel="noopener noreferrer">
        {b.caption || "Открыть видео"}
      </a>
    );
  if (!b.asset) return null;
  return load ? (
    <Binary
      url={publicPath + "/" + cid + "/media/" + b.asset}
      alt={b.caption || "Видео работы"}
      video
    />
  ) : (
    <Button type="button" className="button outline" onClick={() => set(true)}>
      Смотреть видео{b.caption ? " · " + b.caption : ""}
    </Button>
  );
}
export function Metric({ b }: { b: Block }) {
  return (
    <div className="case-metric">
      <strong>
        {b.value} {b.unit}
      </strong>
      <span>{b.title}</span>
      {b.note && <p>{b.note}</p>}
      <small>По данным автора</small>
    </div>
  );
}
function Content({ cid, blocks }: { cid: string; blocks: Block[] }) {
  return (
    <div className="case-blocks">
      {blocks.map((b) => {
        switch (b.kind) {
          case "text":
            if (b.purpose === "result")
              return (
                <section key={b.id}>
                  <h2>Результат</h2>
                  <p className="case-text">{b.text}</p>
                </section>
              );
            return (
              <p key={b.id} className="case-text">
                {b.text}
              </p>
            );
          case "metric":
            return <Metric key={b.id} b={b} />;
          case "link":
            return webLink(b.url) ? (
              <a key={b.id} href={b.url} target="_blank" rel="noopener noreferrer">
                {b.caption || b.url}
              </a>
            ) : null;
          case "video":
            return <Movie key={b.id} cid={cid} b={b} />;
          case "stage":
            return (
              <section key={b.id} className="case-stage">
                <h3>{b.title}</h3>
                {b.period && <small>{b.period}</small>}
                {b.text && <p className="case-text">{b.text}</p>}
                <Content cid={cid} blocks={b.blocks || []} />
              </section>
            );
          default:
            return (
              <figure key={b.id}>
                <div className="case-gallery">
                  {(b.kind === "gallery" ? b.assets || [] : b.asset ? [b.asset] : []).map((id) => (
                    <Photo key={id} cid={cid} aid={id} caption={b.caption || "Материал кейса"} />
                  ))}
                </div>
                {b.caption && <figcaption>{b.caption}</figcaption>}
              </figure>
            );
        }
      })}
    </div>
  );
}
export function Body({ id, d }: { id: string; d: Data }) {
  return (
    <article className="record-preview portfolio-case">
      <p>{[d.author, d.direction].filter(Boolean).join(" · ")}</p>
      <h1>{d.title || "Без названия"}</h1>
      <p>{[states[d.work_state], d.period].filter(Boolean).join(" · ")}</p>
      {d.cover && <Photo cid={id} aid={d.cover} caption="Обложка кейса" />}
      <p className="case-text">{d.summary}</p>
      {d.role && <p>Роль автора · {d.role}</p>}
      {!!d.skills.length && <p>{d.skills.join(" · ")}</p>}
      <Content cid={id} blocks={d.blocks} />
    </article>
  );
}
export function Card({
  row,
  mine = false,
  mode,
  control,
}: {
  row: Entry;
  mine?: boolean;
  mode?: Mode;
  control?: ReactNode;
}) {
  const fallback = useFavoriteMode();
  const context = mode ?? fallback;
  const c = row.card;
  return (
    <article className="record-card portfolio-card">
      <p className="card-byline">{[c.author, c.direction].filter(Boolean).join(" · ")}</p>
      <h2>
        <Link
          state={{ favoriteMode: context }}
          to={mine ? "/portfolio/" + row.id + "/edit" : "/portfolio/" + row.id}
        >
          {c.title || "Без названия"}
        </Link>
      </h2>
      {c.cover && <Photo cid={row.id} aid={c.cover} interactive={false} caption={c.title} />}
      {!c.cover && c.visual && <small>Визуальные материалы внутри кейса</small>}
      <p>{c.summary}</p>
      {!c.cover && c.metric && <Metric b={c.metric} />}{" "}
      {!!c.skills.length && <p>{c.skills.slice(0, 6).join(" · ")}</p>}
      <small>
        {[
          states[c.work_state],
          mine ? statuses[row.status] : "",
          row.published_at ? date(row.published_at) : "",
          c.stages ? "Этапов: " + c.stages : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {row.status === "published" &&
        (control ?? <Bookmark mode={context} kind="portfolio_case" id={row.id} />)}
    </article>
  );
}
export function Pages({
  page,
  total,
  size,
  change,
}: {
  page: number;
  total: number;
  size: number;
  change: (n: number) => void;
}) {
  return (
    <div className="record-actions">
      {page > 1 && (
        <Button className="button outline" type="button" onClick={() => change(page - 1)}>
          Предыдущая
        </Button>
      )}
      {page * size < total && (
        <Button className="button outline" type="button" onClick={() => change(page + 1)}>
          Следующая
        </Button>
      )}
    </div>
  );
}
export function Collection({ path, mode }: { path: string; mode?: Mode }) {
  const [page, set] = useState(1);
  const { data, error, request } = useRead<Page>(path + "?page=" + page);
  if (!request) return null;
  return (
    <section className="case-collection">
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        <>
          {data.items.length === 0 && <p>Опубликованных работ пока нет.</p>}
          {data.items.map((r) => (
            <Card row={r} mode={mode} key={r.id} />
          ))}
          <Pages {...data} change={set} />
        </>
      ) : (
        <p>Загрузка работ…</p>
      )}
    </section>
  );
}
export function CasePage() {
  const mode = useFavoriteMode();
  const [works, showWorks] = useState(false);
  const { cid } = useParams(),
    navigate = useNavigate();
  const { data, error, request } = useRead<Case>(publicPath + "/" + cid);
  const back = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate("/work/portfolio", { replace: true });
  };
  useTelegramBack(back, 3, true);
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <Button type="button" className="button quiet" onClick={back}>
          ← Назад
        </Button>
        {data ? (
          <>
            <Body id={data.id} d={data.data} />
            {data.status === "published" && (
              <Bookmark mode={mode} kind="portfolio_case" id={data.id} />
            )}
            <Button
              type="button"
              className="button outline"
              aria-expanded={works}
              onClick={() => showWorks(!works)}
            >
              Все работы автора
            </Button>
            {works && (
              <Collection mode={mode} key={data.id} path={publicPath + "/" + data.id + "/author"} />
            )}
            {data.own && (
              <Link className="button outline" to={"/portfolio/" + cid + "/edit"}>
                Управление кейсом
              </Link>
            )}
            {!!data.resumes.length && (
              <section>
                <h2>Опубликованные резюме автора</h2>
                {data.resumes.map((r) => (
                  <p key={r.id}>
                    <Link state={{ favoriteMode: mode }} to={"/resumes/" + r.id}>
                      {r.title}
                    </Link>
                  </p>
                ))}
              </section>
            )}
          </>
        ) : (
          <p role={error ? "alert" : "status"}>
            {error || (request ? "Загрузка кейса…" : "Откройте кейс через Telegram.")}
          </p>
        )}
        {cid && data && !data.own && <WriteLink kind="case" id={cid} mode={mode} />}
        {cid && <ReportMenu kind="portfolio_case" id={cid} available={!!data && !data.own} />}
      </main>
    </div>
  );
}
