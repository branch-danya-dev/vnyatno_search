import { BriefcaseBusiness, Clock3, MapPin, Monitor, PanelsTopLeft } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Link } from "react-router-dom";
import { Bookmark } from "../favorites/store";
import type { Mode } from "../navigation/sections";
import { Icon } from "../ui/Icon";
import { type Cash, day, employment, formats, type OfferHit, payKinds, tests } from "./model";
import "./vacancy-card.css";

const numbers = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const symbols: Record<string, string> = { RUB: "₽", USD: "$", EUR: "€" };
function cashLabel(cash: Cash) {
  function amount(raw: string) {
    return Number.isFinite(Number(raw)) ? numbers.format(Number(raw)) : raw;
  }
  const { minimum, maximum, currency } = cash;
  if (minimum == null && maximum == null) return "";
  const from = minimum != null ? amount(minimum) : null;
  const to = maximum != null ? amount(maximum) : null;
  const range =
    from === to ? from : from && to ? from + "–" + to : from ? "от " + from : "до " + to;
  return [range, currency && (symbols[currency] || currency), cash.unit && "/ " + cash.unit]
    .filter(Boolean)
    .join(" ");
}

function Pay({ row }: { row: OfferHit }) {
  if (row.kind === "job") {
    const salary = row.salary;
    const value = salary && cashLabel(salary);
    if (value)
      return (
        <div className="vacancy-pay">
          <p>{value}</p>
          <small>
            {salary.tax === "net"
              ? "После налогов"
              : salary.tax === "gross"
                ? "До налогов"
                : "Налоги не указаны"}
          </small>
        </div>
      );
  } else if (row.payments.length) {
    return (
      <div className="vacancy-pay">
        {row.payments.map((p, index) => {
          const amount = p.cash && cashLabel(p.cash);
          const note = [
            amount && payKinds[p.kind],
            p.terms,
            (p.kind === "equity" || p.kind === "revenue") && "Будущий доход не гарантирован",
            p.kind === "unpaid" && "Без гарантированного вознаграждения",
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: Ordered, read-only payment components can be identical.
            <div key={index}>
              <p>{amount || payKinds[p.kind]}</p>
              {note && <small>{note}</small>}
            </div>
          );
        })}
      </div>
    );
  }
  return <p className="vacancy-unspecified">Вознаграждение пока не указано</p>;
}

export function VacancyCard({
  row,
  mode = "work",
  control,
  reasons,
  to,
}: {
  row: OfferHit;
  mode?: Mode;
  control?: ReactNode;
  reasons?: string[];
  to?: string;
}) {
  const titleId = useId();
  const external = !!row.external_source;
  const title = row.title || "Предложение без названия";
  const meta = [
    {
      key: "format",
      icon: row.work_format === "office" ? PanelsTopLeft : Monitor,
      text: row.work_format && formats[row.work_format],
    },
    {
      key: "employment",
      icon: row.employment === "full" || row.employment === "part" ? Clock3 : BriefcaseBusiness,
      text: row.employment && employment[row.employment],
    },
    { key: "location", icon: MapPin, text: row.location },
  ].filter((m) => m.text);
  const assessment = row.assignment;
  const selection =
    !external &&
    [
      "Этапов отбора: " + row.step_count,
      assessment.kind && tests[assessment.kind],
      assessment.kind === "paid" &&
        assessment.amount != null &&
        cashLabel({
          minimum: assessment.amount,
          maximum: assessment.amount,
          currency: assessment.currency,
          unit: "",
        }),
    ]
      .filter(Boolean)
      .join(" · ");
  const provenance = external
    ? ["Внешняя вакансия", row.source_name || row.external_source].join(" · ")
    : row.kind === "project"
      ? "Проект"
      : "";
  return (
    <article className="record-card saved-card vacancy-card" aria-labelledby={titleId}>
      <Link
        className="vacancy-link discovery-item"
        to={to || (external ? "/external/" : "/offers/") + row.id}
        state={{ favoriteMode: mode }}
        aria-labelledby={titleId}
      >
        <div className="vacancy-heading">
          <p className="vacancy-employer">{row.team_name || "Работодатель не указан"}</p>
          <h2 id={titleId}>{title}</h2>
        </div>
        <Pay row={row} />
        {meta.length > 0 && (
          <ul className="vacancy-meta">
            {meta.map(({ key, icon: Glyph, text }) => (
              <li key={key}>
                <Glyph aria-hidden="true" size={15} strokeWidth={1.5} />
                {text}
              </li>
            ))}
          </ul>
        )}
        <div className="vacancy-bottom">
          <div className="vacancy-notes">
            {selection && <p>{selection}</p>}
            {provenance && <p>{provenance}</p>}
            {row.response_pct != null && <p>Ответы работодателя · {row.response_pct}%</p>}
            {!!reasons?.length && <p>{reasons.join(" · ")}</p>}
            {row.published_at && <time dateTime={row.published_at}>{day(row.published_at)}</time>}
          </div>
          <span className="vacancy-open" aria-hidden="true">
            <span>
              <Icon name="arrow" />
            </span>
          </span>
        </div>
      </Link>
      {control ?? <Bookmark mode={mode} kind={external ? "external" : "offer"} id={row.id} />}
    </article>
  );
}
