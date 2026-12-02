import {
  ArrowRight,
  BriefcaseBusiness,
  Clock3,
  Copy,
  FileText,
  Link2,
  LockKeyhole,
  MoreHorizontal,
  Pencil,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useSubmit } from "../interaction/model";
import { useResumeClient } from "../resume/api";
import {
  type Action,
  statusActions as allowed,
  formats,
  actionNames as names,
  type ResumeData,
  type Summary,
  statuses,
} from "../resume/model";
import { Photo } from "../resume/Photo";
import { BottomSheet } from "../ui/BottomSheet";
import { Button } from "../ui/FormControls";
import { Pager, SwipeCard } from "./CollectionControls";
export type ProfileResume = Summary & {
  attached: number;
  experience_months: number;
  data: Pick<
    ResumeData,
    | "first_name"
    | "last_name"
    | "city"
    | "salary"
    | "salary_period"
    | "currency"
    | "tax"
    | "specialization"
    | "about"
    | "skills"
    | "formats"
    | "no_experience"
  >;
};
export type Overview = { resumes: ProfileResume[]; case_ids: string[]; additional: boolean };
const moneySymbols: Record<string, string> = { RUB: "₽", USD: "$", EUR: "€" };
export function ResumeCollection({
  data,
  selected,
  select,
  name,
  list,
  setList,
  refresh,
}: {
  data: Overview;
  selected: string;
  select: (id: string) => void;
  name: string;
  list: boolean;
  setList: (v: boolean) => void;
  refresh: () => void;
}) {
  const api = useResumeClient(),
    op = useSubmit(),
    nav = useNavigate(),
    { pathname } = useLocation();
  const [menu, setMenu] = useState(false),
    [copy, setCopy] = useState(false),
    [adding, setAdding] = useState(false);
  const rows = data.resumes,
    index = adding
      ? rows.length
      : Math.max(
          0,
          rows.findIndex((r) => r.id === selected),
        ),
    row = rows[index];
  const newCard = !row;
  const choose = (i: number) => {
    if (i < 0 || i > rows.length) return;
    setAdding(i === rows.length);
    if (rows[i]) select(rows[i].id);
    setList(false);
  };
  const open = (id: string) => {
    select(id);
    setAdding(false);
    nav(pathname + "/resumes/" + id + "/edit");
  };
  const create = () =>
    void op.run(async () => {
      if (api) open((await api.create()).id);
    });
  function action(r: ProfileResume, a: Action | "delete") {
    if (!api) return;
    if (
      a === "delete" &&
      !window.confirm("Удалить это резюме вместе с фотографией? Восстановить его будет невозможно.")
    )
      return;
    void op.run(async () => {
      if (a === "delete") await api.remove(r);
      else {
        const result = await api.action(r, a);
        if (a === "duplicate") {
          setCopy(false);
          setMenu(false);
          open(result.id);
          return;
        }
      }
      setMenu(false);
      refresh();
    });
  }
  return (
    <>
      {op.error && <p role="alert">{op.error}</p>}
      {list && rows.length > 1 ? (
        <section className="pc-list pc-view" aria-label="Список резюме">
          {rows.map((r, i) => (
            <Button type="button" className="pc-list-row" key={r.id} onClick={() => choose(i)}>
              <FileText />
              <span>
                <strong>{r.position || "Резюме без названия"}</strong>
                <small>{statuses[r.status]}</small>
              </span>
              <ArrowRight />
            </Button>
          ))}
          <Button type="button" className="pc-list-row" onClick={() => choose(rows.length)}>
            <Plus />
            Ещё одно резюме
          </Button>
        </section>
      ) : (
        <>
          <SwipeCard
            label="Карточки резюме"
            index={index}
            ids={[...rows.map((r) => r.id), "add"]}
            choose={choose}
            render={(i) => {
              const row = rows[i],
                d = row?.data;
              const age = row?.experience_months || 0;
              const exp = d?.no_experience
                ? "Без опыта"
                : age
                  ? [
                      Math.floor(age / 12) ? Math.floor(age / 12) + " г." : "",
                      age % 12 ? (age % 12) + " мес." : "",
                    ]
                      .filter(Boolean)
                      .join(" ") + " опыта"
                  : "";
              const meta = [exp, d?.city, ...(d?.formats ?? []).map((v) => formats[v])].filter(
                Boolean,
              );
              return row && d ? (
                <article className="pc-card resume-card" data-profile-resume={row.id}>
                  <div className="pc-byline">
                    <span>{[d.first_name, d.last_name].filter(Boolean).join(" ") || name}</span>
                    <small className="pc-status" data-live={row.status === "published"}>
                      {statuses[row.status]}
                    </small>
                  </div>
                  <div className="pc-card-body">
                    <h2>{row.position || d.specialization || "Резюме без названия"}</h2>
                    {row.has_photo && (
                      <div className="pc-photo">
                        <Photo row={row} />
                      </div>
                    )}
                    {d.salary != null && (
                      <div className="pc-pay">
                        {d.salary.toLocaleString("ru-RU")} {moneySymbols[d.currency] || d.currency}{" "}
                        <small>
                          {[
                            d.salary_period && "/ " + d.salary_period,
                            d.tax === "net" ? "после налогов" : "до налогов",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                    )}
                    {meta.length > 0 && (
                      <p className="pc-meta">
                        <Clock3 />
                        {meta.join(" · ")}
                      </p>
                    )}
                    {d.about && <p className="pc-excerpt">{d.about}</p>}
                    {!!d.skills.length && (
                      <p className="pc-skills">{d.skills.slice(0, 5).join(" / ")}</p>
                    )}
                  </div>
                  <div className="pc-bottom">
                    <Link className="pc-related" to={"/profile/resumes/" + row.id + "/portfolio"}>
                      <Link2 />
                      Прикреплено кейсов · {row.attached}
                    </Link>
                    <div className="pc-actions">
                      <small>
                        Обновлено {new Date(row.updated_at).toLocaleDateString("ru-RU")}
                      </small>
                      <Button
                        type="button"
                        className="pc-icon"
                        aria-label="Управление резюме"
                        onClick={() => setMenu(true)}
                      >
                        <MoreHorizontal />
                      </Button>
                      {row.status !== "archived" && (
                        <Link
                          className="pc-icon"
                          aria-label="Редактировать"
                          to={pathname + "/resumes/" + row.id + "/edit"}
                        >
                          <Pencil />
                        </Link>
                      )}
                      <Link
                        className="pc-icon pc-primary-icon"
                        aria-label="Предпросмотр"
                        to={pathname + "/resumes/" + row.id + "/preview"}
                      >
                        <ArrowRight />
                      </Link>
                    </div>
                  </div>
                </article>
              ) : (
                <article className="pc-card pc-add">
                  <small className="pc-meta">
                    {rows.length > 0 && !data.additional ? (
                      <>
                        <LockKeyhole />
                        Доступно по подписке
                      </>
                    ) : (
                      <>
                        <BriefcaseBusiness />
                        {name}
                      </>
                    )}
                  </small>
                  <div className="pc-paper" aria-hidden="true">
                    <i />
                    <i />
                    <Plus />
                  </div>
                  <h2>{rows.length ? "Ещё одно резюме" : "Создать резюме"}</h2>
                  <p>
                    {rows.length
                      ? "Для другой роли, другого акцента и своей подборки кейсов."
                      : "У вас пока нет резюме."}
                  </p>
                  <div className="pc-add-foot">
                    {!rows.length || data.additional ? (
                      <>
                        <Button
                          type="button"
                          className="pc-pill"
                          disabled={op.busy}
                          onClick={create}
                        >
                          Создать резюме
                        </Button>
                        {!!rows.length && (
                          <Button
                            type="button"
                            className="pc-text-btn"
                            onClick={() => setCopy(true)}
                          >
                            Создать на основе другого
                          </Button>
                        )}
                      </>
                    ) : (
                      <>
                        <Link className="pc-pill" to="/billing">
                          Посмотреть условия
                        </Link>
                        <small>Подписка помогает развивать «внятно».</small>
                      </>
                    )}
                  </div>
                </article>
              );
            }}
          />
          {!!rows.length && (
            <Pager total={rows.length + 1} index={index} move={(step) => choose(index + step)}>
              {!newCard && (
                <Button type="button" className="pc-text-btn" onClick={() => choose(rows.length)}>
                  <Plus />
                  Ещё резюме
                </Button>
              )}
            </Pager>
          )}
        </>
      )}
      {menu && row && (
        <BottomSheet title="Управление резюме" close={() => setMenu(false)}>
          <div className="pc-menu">
            <Link to={"/profile/resumes/" + row.id + "/portfolio"}>Работы в резюме</Link>
            {allowed[row.status].map((a) => (
              <Button type="button" key={a} disabled={op.busy} onClick={() => action(row, a)}>
                {names[a]}
              </Button>
            ))}
            <Button
              type="button"
              disabled={op.busy}
              onClick={() => {
                if (data.additional) action(row, "duplicate");
                else {
                  setMenu(false);
                  choose(rows.length);
                }
              }}
            >
              Дублировать
            </Button>
            <Button type="button" disabled={op.busy} onClick={() => action(row, "delete")}>
              Удалить
            </Button>
            {op.error && <p role="alert">{op.error}</p>}
          </div>
        </BottomSheet>
      )}
      {copy && (
        <BottomSheet title="Выберите исходное резюме" close={() => setCopy(false)}>
          <div className="pc-menu">
            {rows.map((r) => (
              <Button
                type="button"
                disabled={op.busy}
                key={r.id}
                onClick={() => action(r, "duplicate")}
              >
                <Copy />
                {r.position || "Резюме без названия"}
              </Button>
            ))}
            {op.error && <p role="alert">{op.error}</p>}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
