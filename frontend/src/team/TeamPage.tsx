import { PrivateImage } from "../ui/PrivateImage";
import { teamUrl } from "./api";
import { kinds, type PageData, stageName } from "./model";
export function TeamPage({
  row,
  id,
  published = false,
  revision,
}: {
  row: PageData;
  id: string;
  published?: boolean;
  revision?: number;
}) {
  const d = row.data;
  const facts = [
    ["Направление деятельности", d.activity],
    ["Местоположение", d.location],
    ["Размер команды", d.size],
    ...(d.kind === "organization"
      ? [
          ["Юридическое наименование", d.legal_name],
          ["Год основания", d.founded_year],
          ["Отрасль", d.industry],
        ]
      : [
          ["Цель", d.goal],
          ["Стадия", stageName(d)],
          [
            d.kind === "startup" ? "Продукт или идея" : "Описание проекта",
            d.kind === "startup" ? d.product : d.project_description,
          ],
        ]),
  ];
  return (
    <article className="record-preview">
      <PrivateImage
        url={row.has_logo ? teamUrl(id, published) + "/logo" : null}
        revision={revision}
        alt="Логотип команды"
      />
      <p>{kinds[d.kind]}</p>
      <h1>{d.name || "Команда без названия"}</h1>
      {d.brief && <p>{d.brief}</p>}
      {d.description && <p>{d.description}</p>}
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <section key={label} className="record-block">
            <h2>{label}</h2>
            <p>{value}</p>
          </section>
        ))}
      {d.website && (
        <section className="record-block">
          <h2>Сайт</h2>
          <a href={d.website} target="_blank" rel="noopener noreferrer">
            {d.website}
          </a>
        </section>
      )}
      {d.links.length > 0 && (
        <section className="record-block">
          <h2>Внешние ссылки</h2>
          {d.links.map((url) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer">
              {url}
            </a>
          ))}
        </section>
      )}
    </article>
  );
}
