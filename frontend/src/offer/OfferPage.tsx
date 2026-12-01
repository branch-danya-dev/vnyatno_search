import { Link } from "react-router-dom";
import {
  day,
  employment,
  formats,
  kinds,
  type OfferHit,
  type Page,
  payRange,
  remuneration,
  tests,
} from "./model";

export function OfferCard({ row }: { row: Page | OfferHit }) {
  const d = "data" in row ? row.data : row,
    a = d.assignment;
  const external = !("data" in row) && row.external_source ? row : null;
  return (
    <div className="record-fields offer-facts">
      <p className="card-byline">
        {external ? "Внешняя вакансия · " + external.source_name : kinds[d.kind]} ·{" "}
        {row.team_name || "Команда без названия"}
      </p>
      <h2>{d.title || "Предложение без названия"}</h2>
      <strong className="card-pay">
        {external?.salary?.minimum && !external.salary.maximum
          ? "от "
          : external?.salary?.maximum && !external.salary.minimum
            ? "до "
            : ""}
        {remuneration(d) || "Вознаграждение пока не указано"}
      </strong>
      <p>
        {[d.work_format && formats[d.work_format], d.employment && employment[d.employment]]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {external?.location && <p>{external.location}</p>}
      {external?.salary && !external.salary.tax && <small>Налоги не указаны</small>}
      {d.brief && <p className="offer-brief">{d.brief}</p>}
      {!external && (
        <p className="card-footnote">
          Этапов отбора: {"steps" in d ? d.steps.length : d.step_count}
          {a.kind && ` · ${tests[a.kind]}`}
          {a.kind === "paid" && ` · ${a.amount ?? "—"} ${a.currency ?? ""}`}
        </p>
      )}
      {!("data" in row) && row.response_pct != null && (
        <small>Ответы работодателя · {row.response_pct}%</small>
      )}
      {!("data" in row) && row.published_at && <small>Опубликовано {day(row.published_at)}</small>}
    </div>
  );
}
export function OfferPage({ row, teamPublished }: { row: Page; teamPublished: boolean }) {
  const d = row.data,
    a = d.assignment;
  const facts: [string, string | number | null][] = [
    ["Направление", d.direction],
    ["Открытых позиций", d.openings],
    ["Подробное описание", d.description],
    ...(d.kind === "project" ? [["Результат проекта", d.deliverable] as [string, string]] : []),
    ["Задачи", d.tasks],
    ["Обязанности", d.duties],
    ["Необходимые компетенции", d.required_skills],
    ["Желательные компетенции", d.preferred_skills],
    ["Опыт", d.experience],
    ["Кандидаты без опыта", d.no_experience ? "Рассматриваются" : null],
    ["Уровень квалификации", d.level],
    ["Местоположение", d.location],
    ["График", d.schedule],
    ["Нагрузка", d.workload],
    ["Переезд", d.relocation === null ? null : d.relocation ? "Возможен" : "Не предусмотрен"],
    ["Продолжительность сотрудничества", d.duration],
    ["Дополнительные условия", d.conditions],
    ["Срок первого ответа", d.reply_time],
  ];
  if (d.kind === "job") {
    const s = d.salary;
    facts.unshift(
      [
        "Испытательный срок",
        s.trial === "other"
          ? payRange({ ...s, minimum: s.trial_min, maximum: s.trial_max })
          : s.trial === "same"
            ? "Та же гарантированная оплата"
            : s.trial === "none"
              ? "Без испытательного срока"
              : null,
      ],
      ["Переменные выплаты", s.bonus],
    );
  }
  return (
    <article className="record-preview">
      <OfferCard row={row} />
      {teamPublished && <Link to={`/teams/${row.team_id}`}>Страница команды</Link>}
      {facts
        .filter(([, v]) => v !== null && v !== "")
        .map(([label, v]) => (
          <section className="record-block" key={label}>
            <h3>{label}</h3>
            <p>{v}</p>
          </section>
        ))}
      {d.steps.length > 0 && (
        <section className="record-block">
          <h3>Процесс отбора</h3>
          <ol>
            {d.steps.map((s, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Read-only stages have no local state; identical stages are valid.
              <li key={i}>
                <strong>{s.name}</strong>
                <p>{s.purpose}</p>
                <p>{[s.duration, s.format].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
      {a.kind && a.kind !== "none" && (
        <section className="record-block">
          <h3>{tests[a.kind]}</h3>
          <p>{a.purpose}</p>
          <p>{a.description}</p>
          <p>{a.duration}</p>
          <p>{a.terms}</p>
          {a.kind === "paid" && (
            <p>
              {a.amount} {a.currency}
            </p>
          )}
        </section>
      )}
      {row.published_at && (
        <p>
          Опубликовано {day(row.published_at)} · Срок актуальности до {day(row.expires_at)}
        </p>
      )}
    </article>
  );
}
