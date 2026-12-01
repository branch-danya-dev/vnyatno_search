export const kinds = { job: "Работа", project: "Проект" } as const;
export type Kind = keyof typeof kinds;
export const statuses = {
  published: "Активные",
  draft: "Черновики",
  paused: "Приостановленные",
  closed: "Закрытые",
  archived: "Архив",
} as const;
export const statusLabel = {
  published: "Опубликовано",
  draft: "Черновик",
  paused: "Приостановлено",
  closed: "Закрыто",
  archived: "В архиве",
} as const;
export type Status = keyof typeof statuses;
export const actions = {
  publish: "Опубликовать",
  unpublish: "Снять с публикации",
  pause: "Приостановить",
  resume: "Возобновить",
  renew: "Продлить на 30 дней",
  close: "Закрыть предложение",
  duplicate: "Дублировать",
  archive: "В архив",
  restore: "Восстановить",
} as const;
export type Action = keyof typeof actions;
export const allowed: Record<Status, Action[]> = {
  draft: ["publish", "duplicate", "archive"],
  published: ["renew", "pause", "unpublish", "close", "duplicate", "archive"],
  paused: ["resume", "unpublish", "close", "duplicate", "archive"],
  closed: ["duplicate", "archive"],
  archived: ["restore", "duplicate"],
};
export const employment = {
  full: "Полная занятость",
  part: "Частичная занятость",
  contract: "Договор на услуги",
  project: "Проектное участие",
};
export const formats = { office: "Офис", remote: "Удалённо", hybrid: "Гибрид" };
export const payKinds = {
  fixed: "Фиксированная оплата",
  hourly: "Почасовая оплата",
  regular: "Регулярная оплата",
  result: "За результат",
  equity: "Доля в проекте",
  revenue: "Доля будущей выручки",
  unpaid: "Участие без оплаты",
};
export const tests = {
  none: "Без тестового задания",
  paid: "Оплачиваемое тестовое задание",
  unpaid: "Неоплачиваемое тестовое задание",
};
export type PayKind = keyof typeof payKinds;
export interface Cash {
  minimum: string | null;
  maximum: string | null;
  currency: string | null;
  unit: string;
}
export const emptyCash = (): Cash => ({ minimum: null, maximum: null, currency: null, unit: "" });
export interface Payment {
  kind: PayKind;
  cash: Cash | null;
  terms: string;
  no_guarantee: boolean;
}
export const monetary = (k: PayKind) => !["equity", "revenue", "unpaid"].includes(k);
export interface Salary extends Cash {
  tax: "gross" | "net" | null;
  trial: "none" | "same" | "other" | null;
  trial_min: string | null;
  trial_max: string | null;
  bonus: string;
}
export interface Step {
  name: string;
  purpose: string;
  duration: string;
  format: string;
}
export interface Assignment {
  kind: keyof typeof tests | null;
  purpose: string;
  duration: string;
  description: string;
  terms: string;
  amount: string | null;
  currency: string | null;
}
interface Common {
  title: string;
  direction: string;
  brief: string;
  description: string;
  openings: number | null;
  tasks: string;
  duties: string;
  required_skills: string;
  preferred_skills: string;
  experience: string;
  no_experience: boolean;
  level: string;
  employment: keyof typeof employment | null;
  work_format: keyof typeof formats | null;
  location: string;
  schedule: string;
  workload: string;
  relocation: boolean | null;
  duration: string;
  conditions: string;
  reply_time: string;
  steps: Step[];
  assignment: Assignment;
}
export type Data = Common &
  ({ kind: "job"; salary: Salary } | { kind: "project"; deliverable: string; payments: Payment[] });
export interface Page {
  team_id: string;
  team_name: string;
  published_at: string | null;
  expires_at: string | null;
  data: Data;
}
export interface Offer extends Page {
  id: string;
  team_status: "draft" | "published" | "archived";
  status: Status;
  expired: boolean;
  revision: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}
export function expired(row: Offer) {
  return (
    row.status === "published" &&
    (row.expired || (!!row.expires_at && Date.parse(row.expires_at) <= Date.now()))
  );
}
export function payRange(c: Cash) {
  const value =
    c.minimum === c.maximum ? c.minimum : [c.minimum, c.maximum].filter(Boolean).join("–");
  return [value, c.currency, c.unit && `/ ${c.unit}`].filter(Boolean).join(" ");
}
export interface OfferHit extends Pick<Common, "title" | "work_format" | "employment" | "brief"> {
  external_source?: string | null;
  source_name?: string | null;
  location?: string | null;
  response_pct?: number | null;
  id: string;
  published_at: string;
  team_name: string;
  kind: Kind;
  salary: (Cash & Pick<Salary, "tax">) | null;
  payments: Payment[];
  step_count: number;
  assignment: Pick<Assignment, "kind" | "amount" | "currency">;
}
export function remuneration(d: Data | Pick<OfferHit, "kind" | "salary" | "payments">): string {
  if (d.kind === "job" && d.salary)
    return [
      payRange(d.salary),
      d.salary.tax && (d.salary.tax === "net" ? "после налогов" : "до налогов"),
    ]
      .filter(Boolean)
      .join(" · ");
  if (d.kind !== "project") return "";
  return d.payments
    .map((p) =>
      [
        payKinds[p.kind],
        p.cash && payRange(p.cash),
        p.terms,
        p.kind === "unpaid" && "Без гарантированного вознаграждения",
        ["equity", "revenue"].includes(p.kind) && "Будущий доход не гарантирован",
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join(" + ");
}
export const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("ru-RU") : "—");
export const recordPath = (row: Offer, view: "edit" | "preview") =>
  `/hire/hiring/${row.team_id}/${row.id}/${view}`;
