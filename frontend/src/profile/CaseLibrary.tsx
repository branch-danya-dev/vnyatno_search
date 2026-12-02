import { ArrowRight, ChevronLeft, ChevronRight, FileText, Pencil, Plus, Video } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useRead, useSubmit } from "../interaction/model";
import {
  type Block,
  type Case,
  type Entry,
  ownPath,
  type Page,
  publicPath,
  statuses,
} from "../portfolio/model";
import { Binary } from "../portfolio/Views";
import { Button } from "../ui/FormControls";
import { PrivateImage } from "../ui/PrivateImage";
import { Pager, SwipeCard } from "./CollectionControls";

type PrivateEntry = Entry & { attached: number };
function media(blocks: Block[]): Block[] {
  return blocks.flatMap((b) => (b.kind === "stage" ? media(b.blocks || []) : [b]));
}
export function AddCase({ select }: { select: (id: string) => void }) {
  const op = useSubmit(),
    { request } = useRead(null),
    nav = useNavigate(),
    loc = useLocation();
  return (
    <>
      <Button
        type="button"
        className="pc-icon pc-primary-icon"
        disabled={op.busy || !request}
        aria-label="Добавить кейс"
        onClick={() =>
          void op.run(async () => {
            if (!request) return;
            const r = await request(ownPath, { method: "POST" });
            select(r.id);
            nav("/portfolio/" + r.id + "/edit", {
              state: { profileLibrary: loc.pathname + "?cases=1" },
            });
          })
        }
      >
        <Plus />
      </Button>
      {op.error && <p role="alert">{op.error}</p>}
    </>
  );
}
export function CaseLibrary({
  ids,
  selected,
  select,
  list,
  setList,
  active,
  ready,
}: {
  ids: string[];
  selected: string;
  select: (id: string) => void;
  list: boolean;
  setList: (v: boolean) => void;
  active: boolean;
  ready: boolean;
}) {
  const idx = Math.max(0, ids.indexOf(selected)),
    id = ids[idx];
  const { pathname } = useLocation(),
    state = { profileLibrary: pathname + "?cases=1" };
  const [offset, setOffset] = useState<number | null>(null);
  const size = 12,
    page = Math.max(
      1,
      Math.min(offset ?? Math.floor(idx / size) + 1, Math.ceil(ids.length / size)),
    );
  const items = useRead<Omit<Page, "items"> & { items: PrivateEntry[] }>(
    active && list ? ownPath + "?size=" + size + "&page=" + page : null,
  );
  const detail = useRead<Case & { attached: number }>(id && !list ? ownPath + "/" + id : null);
  const move = (step: number) => {
    const target = ids[idx + step];
    if (target) select(target);
  };
  if (!ready) return <p role="status">Загрузка библиотеки…</p>;
  if (!ids.length)
    return (
      <article className="pc-card pc-empty">
        <FileText />
        <h2>Первый кейс</h2>
        <p>Добавьте работу в личную библиотеку. Её можно будет прикрепить к резюме.</p>
      </article>
    );
  if (list)
    return (
      <section className="pc-list pc-view" aria-label="Список кейсов">
        {items.error ? (
          <p role="alert">
            {items.error}{" "}
            <Button type="button" onClick={items.refresh}>
              Повторить
            </Button>
          </p>
        ) : !items.data ? (
          <p role="status">Загрузка кейсов…</p>
        ) : (
          items.data.items.map((r: PrivateEntry) => (
            <Button
              type="button"
              className="pc-list-row"
              key={r.id}
              onClick={() => {
                select(r.id);
                setOffset(null);
                setList(false);
              }}
            >
              <span className="pc-thumb">
                {r.card.cover ? (
                  <PrivateImage
                    url={publicPath + "/" + r.id + "/media/" + r.card.cover + "?thumb=true"}
                    alt=""
                  />
                ) : (
                  <FileText />
                )}
              </span>
              <span>
                <strong>{r.card.title || "Кейс без названия"}</strong>
                <small>
                  {statuses[r.status]} ·{" "}
                  {r.attached ? "В резюме · " + r.attached : "Не прикреплён к резюме"}
                </small>
              </span>
              <ChevronRight />
            </Button>
          ))
        )}
        {ids.length > size && (
          <div className="pc-pager">
            <Button
              type="button"
              className="pc-icon"
              aria-label="Предыдущая страница"
              disabled={page <= 1}
              onClick={() => setOffset(page - 1)}
            >
              <ChevronLeft />
            </Button>
            <small>
              {page} / {Math.ceil(ids.length / size)}
            </small>
            <Button
              type="button"
              className="pc-icon"
              aria-label="Следующая страница"
              disabled={page * size >= ids.length}
              onClick={() => setOffset(page + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </section>
    );
  const r = detail.data,
    d = r?.data,
    nodes = d ? media(d.blocks) : [],
    picture = nodes.find((b) => b.kind === "image" || b.kind === "gallery"),
    movie = nodes.find((b) => b.kind === "video"),
    metric = nodes.find((b) => b.kind === "metric");
  const cover = d?.cover || picture?.asset || picture?.assets?.[0],
    assets = publicPath + "/" + id + "/media/",
    edit = "/portfolio/" + id + "/edit";
  return (
    <>
      <SwipeCard label="Карточки кейсов" move={move}>
        <article className="pc-card pc-case" data-case={id}>
          {detail.error ? (
            <p role="alert">
              {detail.error}{" "}
              <Button type="button" onClick={detail.refresh}>
                Повторить
              </Button>
            </p>
          ) : !r || !d ? (
            <p role="status">Загрузка кейса…</p>
          ) : (
            <>
              <div className="pc-byline">
                <small className="pc-overline">
                  {[d.direction, d.period].filter(Boolean).join(" · ")}
                </small>
              </div>
              {(cover || movie?.asset) && (
                <div className="pc-visual">
                  {cover ? (
                    <PrivateImage
                      url={assets + cover + "?thumb=true"}
                      alt={picture?.caption || d.title || "Материал кейса"}
                    />
                  ) : (
                    <Binary
                      url={assets + movie?.asset}
                      alt={movie?.caption || "Видео кейса"}
                      video
                    />
                  )}
                </div>
              )}
              <div className="pc-card-body">
                <h2>{d.title || "Кейс без названия"}</h2>
                {!cover && movie?.url && (
                  <p className="pc-meta">
                    <Video />
                    {movie.caption || "Видео в кейсе"}
                  </p>
                )}
                {!cover && !movie && metric && (
                  <p className="pc-case-metric">
                    {metric.value}
                    {metric.unit}
                    <small>{metric.title}</small>
                  </p>
                )}
                {d.summary && <p className="pc-excerpt">{d.summary}</p>}
                {d.role && (
                  <div className="pc-contribution">
                    <small className="pc-overline">Мой вклад</small>
                    <p className="pc-excerpt">{d.role}</p>
                  </div>
                )}
              </div>
              <div className="pc-actions pc-case-actions">
                <small>
                  {statuses[r.status]}
                  <br />
                  {r.attached ? "В резюме · " + r.attached : "Не прикреплён к резюме"}
                </small>
                <Link to={edit} state={state} className="pc-icon" aria-label="Редактировать кейс">
                  <Pencil />
                </Link>
                <Link
                  to={edit + "?preview=1"}
                  state={state}
                  aria-label="Открыть кейс"
                  className="pc-icon pc-primary-icon"
                >
                  <ArrowRight />
                </Link>
              </div>
            </>
          )}
        </article>
      </SwipeCard>
      <Pager index={idx} total={ids.length} move={move}>
        Кейс {idx + 1} из {ids.length}
      </Pager>
    </>
  );
}
