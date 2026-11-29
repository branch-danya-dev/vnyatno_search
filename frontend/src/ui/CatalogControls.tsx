import { Icon } from "./Icon";

const catalogs = {
  feed: { search: "Должность, компания или навык", tabs: ["Для тебя", "Работа", "Проекты"] },
  portfolio: { search: "Кейсы, люди, направления", tabs: ["Для тебя", "Дизайн", "Аналитика"] },
  specialists: { search: "Имя, специализация или навык", tabs: ["Для тебя", "Резюме", "Кейсы"] },
};

export function CatalogControls({ slug, hiring }: { slug: string; hiring: boolean }) {
  const catalog = Object.hasOwn(catalogs, slug)
    ? catalogs[slug as keyof typeof catalogs]
    : undefined;
  const tabs =
    catalog?.tabs ??
    (slug === "hiring"
      ? ["Активные", "Черновики", "Архив"]
      : slug === "my"
        ? hiring
          ? ["Специалисты", "Кейсы"]
          : ["Вакансии", "Проекты", "Кейсы"]
        : []);
  if (!tabs.length) return null;
  return (
    <div className="catalog-controls">
      {catalog && (
        <div
          className="search-row"
          title="Поиск и фильтры будут доступны после подключения каталога"
        >
          <label className="search-field">
            <Icon name="search" />
            <input
              type="search"
              aria-label={catalog.search}
              placeholder={catalog.search}
              disabled
            />
          </label>
          <button
            type="button"
            className="button outline filter"
            aria-label="Расширенные фильтры"
            disabled
          >
            <Icon name="filter" />
          </button>
        </div>
      )}
      <fieldset className="filter-tabs" aria-label="Категории">
        {tabs.map((tab, i) => (
          <button
            type="button"
            className="button filter-tab"
            key={tab}
            aria-pressed={i === 0}
            disabled
          >
            {tab}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
