import type { ReactNode } from "react";
import { employment, formats, type Resume } from "./model";
import { Photo } from "./Photo";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="resume-block">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
export type ResumePage = Pick<Resume, "id" | "has_photo" | "data" | "experience_months"> & {
  revision?: number;
};
export function Preview({ row, published = false }: { row: ResumePage; published?: boolean }) {
  const d = row.data;
  const conditions = [
    ...d.employment.map((x) => employment[x]),
    ...d.formats.map((x) => formats[x]),
    d.relocation === null ? "" : d.relocation ? "Готовность к переезду" : "Без переезда",
  ].filter(Boolean);
  const professional = [d.specialization, d.level].filter(Boolean).join(" · ");
  return (
    <article className="resume-preview">
      <Photo row={row} published={published} />
      <h1>{d.position || "Резюме"}</h1>
      <p className="account-name">{[d.first_name, d.last_name].filter(Boolean).join(" ")}</p>
      {d.city && <p>{d.city}</p>}
      {professional && <p>{professional}</p>}
      {d.about && (
        <Block title="О себе">
          <p>{d.about}</p>
        </Block>
      )}
      {(conditions.length > 0 || d.salary !== null) && (
        <Block title="Условия работы">
          {d.salary !== null && (
            <p>
              {d.salary.toLocaleString("ru-RU")} {d.currency}
              {d.salary_period && ` / ${d.salary_period}`} ·{" "}
              {d.tax === "net" ? "после вычета налогов" : "до вычета налогов"}
            </p>
          )}
          {conditions.length > 0 && <p>{conditions.join(" · ")}</p>}
        </Block>
      )}
      {d.skills.length > 0 && (
        <Block title="Компетенции">
          <p>{d.skills.join(" · ")}</p>
        </Block>
      )}
      {(d.no_experience || d.experience.length > 0) && (
        <Block title="Опыт работы">
          {d.no_experience ? (
            <p>Без опыта работы</p>
          ) : (
            <>
              {row.experience_months > 0 && (
                <p>
                  Общий стаж:{" "}
                  {Math.floor(row.experience_months / 12) > 0
                    ? `${Math.floor(row.experience_months / 12)} г. `
                    : ""}
                  {row.experience_months % 12} мес.
                </p>
              )}
              {d.experience.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: Static ordered preview can contain identical entries.
                <div key={i}>
                  <h3>{[r.role, r.company].filter(Boolean).join(" · ")}</h3>
                  <p>
                    {[r.start, r.current ? "по настоящее время" : r.end]
                      .filter(Boolean)
                      .join(" — ")}
                  </p>
                  {r.duties && <p>{r.duties}</p>}
                  {r.results && <p>{r.results}</p>}
                </div>
              ))}
            </>
          )}
        </Block>
      )}
      {d.education.length > 0 && (
        <Block title="Образование">
          {d.education.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Static ordered preview can contain identical entries.
            <p key={i}>
              {[r.school, r.subject, r.level, r.year, r.unfinished ? "Обучение не завершено" : ""]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ))}
        </Block>
      )}
      {d.languages.length > 0 && (
        <Block title="Языки">
          <p>{d.languages.map((x) => [x.name, x.level].filter(Boolean).join(" — ")).join(", ")}</p>
        </Block>
      )}
      {d.certificates.length > 0 && (
        <Block title="Сертификаты">
          <p>{d.certificates.join("\n")}</p>
        </Block>
      )}
      {d.links.length > 0 && (
        <Block title="Ссылки">
          {d.links.map((x, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Static ordered preview can contain identical entries.
            <p key={i}>
              <a href={x} rel="noopener noreferrer" target="_blank">
                {x}
              </a>
            </p>
          ))}
        </Block>
      )}
      {d.extra && (
        <Block title="Дополнительная информация">
          <p>{d.extra}</p>
        </Block>
      )}
    </article>
  );
}
