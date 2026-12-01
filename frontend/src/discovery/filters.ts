import * as offers from "../offer/model";
import * as resumes from "../resume/model";

export type Catalog = "offers" | "resumes";
export type Filters = Record<string, string>;
export interface Field {
  key: string;
  label: string;
  options?: Record<string, string>;
  type?: "date" | "number";
}
const yesNo = { true: "Да", false: "Нет" };
export const sortLabels = { relevance: "По релевантности", new: "Сначала новые", pay: "По оплате" };
export function fields(catalog: Catalog, tab: string, filters: Filters): Field[] {
  const jobs = catalog === "offers",
    projects = jobs && tab === "project";
  const list: Field[] = [
    {
      key: "sort",
      label: "Сортировка",
      options:
        projects || filters.project_model || filters.salary_state === "none"
          ? { relevance: sortLabels.relevance, new: sortLabels.new }
          : sortLabels,
    },
    { key: "direction", label: "Профессиональное направление" },
    {
      key: "work_format",
      label: "Формат работы",
      options: jobs ? offers.formats : resumes.formats,
    },
    {
      key: "employment",
      label: "Тип занятости",
      options: jobs ? offers.employment : resumes.employment,
    },
    { key: "location", label: "Местоположение" },
    { key: "no_experience", label: jobs ? "Можно без опыта" : "Без опыта работы", options: yesNo },
  ];
  if (jobs && !projects)
    list.push(
      { key: "origin", label: "Источник вакансий" },
      {
        key: "include_unknown_pay",
        label: "Показывать вакансии без указанной зарплаты",
        options: yesNo,
      },
    );
  if (jobs)
    list.push(
      { key: "skills", label: "Необходимые компетенции" },
      { key: "experience", label: "Требуемый опыт" },
      { key: "reply_time", label: "Срок первого ответа" },
      { key: "min_steps", label: "Этапов отбора от", type: "number" },
      { key: "max_steps", label: "Этапов отбора до", type: "number" },
      {
        key: "assignment",
        label: "Тестовое задание",
        options: { present: "Есть задание", ...offers.tests },
      },
    );
  else
    list.push(
      { key: "skills", label: "Компетенции" },
      { key: "case_terms", label: "Ключевые слова в кейсах" },
      { key: "level", label: "Уровень квалификации" },
      { key: "min_months", label: "Стаж от, месяцев", type: "number" },
      { key: "max_months", label: "Стаж до, месяцев", type: "number" },
      { key: "language", label: "Язык" },
      { key: "relocation", label: "Готовность к переезду", options: yesNo },
      {
        key: "salary_state",
        label: "Зарплатные ожидания",
        options: { known: "Указаны", none: "Не указаны" },
      },
    );
  if (jobs && tab !== "job")
    list.push({
      key: "project_model",
      label: "Модель вознаграждения проекта",
      options: { ...offers.payKinds, combined: "Комбинированная" },
    });
  if (filters.salary_state !== "none") {
    list.push({ key: "currency", label: "Валюта (код)" });
    if (!projects && !filters.project_model) {
      list.push(
        { key: "salary", label: jobs ? "Желаемая оплата от" : "Бюджет до", type: "number" },
        { key: "tax", label: "Налоги", options: { net: "После вычета", gross: "До вычета" } },
        {
          key: "period",
          label: "Период оплаты",
          options: Object.fromEntries(resumes.periods.map((p) => [p, p])),
        },
      );
      if (jobs)
        list.push({
          key: "salary_mode",
          label: "Сравнение диапазона",
          options: {
            possible: "Верхняя граница допускает сумму",
            guaranteed: "Минимум не ниже суммы",
          },
        });
    }
  }
  return [
    ...list,
    { key: "since", label: "Опубликовано с", type: "date" },
    { key: "until", label: "Опубликовано по", type: "date" },
  ];
}
export function normalize(catalog: Catalog, tab: string, values: Filters) {
  const result: Filters = {};
  for (const f of fields(catalog, tab, values)) {
    const value = values[f.key]?.trim();
    if (value && (!f.options || Object.hasOwn(f.options, value))) result[f.key] = value;
  }
  return result;
}
export function invalid(f: Filters) {
  if ((f.salary || f.sort === "pay") && (!f.currency || !f.tax || !f.period))
    return "Для сравнения оплаты укажите валюту, налоги и период.";
  if (f.currency && !/^[A-Z]{3}$/.test(f.currency)) return "Введите трёхбуквенный код валюты.";
  if (f.since && f.until && f.since > f.until)
    return "Дата окончания должна быть не раньше начала.";
  for (const [a, b] of [
    ["min_steps", "max_steps"],
    ["min_months", "max_months"],
  ]) {
    if (f[a] && f[b] && Number(f[a]) > Number(f[b]))
      return "Верхняя граница должна быть не меньше нижней.";
  }
  return "";
}
export interface Context {
  q: string;
  tab: string;
  filters: Filters;
  source: string | null;
  personalKind?: string;
  page: number;
}
export const initial: Context = { q: "", tab: "personal", filters: {}, source: null, page: 1 };
export function read(key: string, catalog: Catalog): Context {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    if (!v || typeof v.q !== "string") return initial;
    const tab = (catalog === "offers" ? ["job", "project"] : ["all"]).includes(v.tab)
      ? v.tab
      : "personal";
    const filters = normalize(catalog, tab, v.filters || {});
    return {
      personalKind:
        tab === "personal" && ["project", "job"].includes(v.personalKind)
          ? v.personalKind
          : undefined,
      q: v.q.slice(0, 160),
      tab,
      filters: invalid(filters) ? {} : filters,
      page: Number.isInteger(v.page) && v.page >= 1 && v.page <= 1000000 ? v.page : 1,
      source: typeof v.source === "string" ? v.source : null,
    };
  } catch {
    return initial;
  }
}
