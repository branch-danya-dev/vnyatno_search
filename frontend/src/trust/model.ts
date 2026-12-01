export const api = "/api/v1/trust";
export const labels: Record<string, string> = {
  report: "Жалоба",
  verification: "Верификация",
  appeal: "Обжалование",
  submitted: "Отправлено",
  reviewing: "На рассмотрении",
  awaiting_information: "Требуется уточнение",
  confirmed: "Нарушение подтверждено",
  rejected: "Отклонено",
  closed: "Закрыто",
  verified: "Подтверждено",
  revoked: "Подтверждение отозвано",
  upheld: "Мера оставлена в силе",
  overturned: "Мера отменена",
  pending: "Заявка на рассмотрении",
  unverified: "Сведения пока не подтверждены",
  external: "Внешняя вакансия",
  external_removed: "Материал удалён по требованию правообладателя",
  offer: "Предложение",
  team: "Команда",
  resume: "Резюме",
  portfolio_case: "Кейс",
  interaction: "Взаимодействие",
  participant: "Действия участника",
  restriction: "Ограничение",
  account: "Ограничение аккаунта",
  publication: "Ограничение публикаций",
  applications: "Ограничение откликов",
  invitations: "Ограничение приглашений",
  hide: "Скрытие публикации",
  suspend_team: "Приостановка команды",
  warning: "Предупреждение",
  measure: "Применена мера",
  cancelled: "Мера отменена",
  clarified: "Получено уточнение",
  inaccurate: "Недостоверная информация",
  fake: "Фиктивное предложение",
  pay: "Расхождение в оплате",
  selection: "Изменились условия отбора",
  assignment: "Нарушение условий тестового задания",
  fraud: "Мошенничество",
  spam: "Спам",
  abuse: "Оскорбления или преследование",
  privacy: "Нарушение конфиденциальности",
  rights: "Нарушение прав на материалы",
  other: "Другое",
  organization: "Сведения об организации подтверждены",
  representative: "Связь представителя с командой подтверждена",
  project: "Сведения о проекте подтверждены",
  candidate: "Соискатель",
  employer: "Работодатель",
  sent: "Отправлено",
  accept: "Подтверждён интерес",
  decline: "Отказ",
  review: "Начато рассмотрение",
  withdraw: "Отзыв",
  close: "Завершено",
  complete: "Подтверждено сотрудничество",
  role_admin: "Назначен администратор",
  role_moderator: "Назначен модератор",
  role_member: "Сняты полномочия",
  title: "Название",
  kind: "Тип",
  salary: "Оплата",
  payments: "Вознаграждение",
  steps: "Этапы отбора",
  reply_time: "Срок ответа",
  brief: "Краткое описание",
  employment: "Занятость",
  work_format: "Формат",
  minimum: "От",
  maximum: "До",
  currency: "Валюта",
  tax: "Налоги",
  unit: "Период",
  amount: "Сумма",
  bonus: "Бонусы и премии",
  trial: "Оплата на испытательном сроке",
  trial_min: "От на испытательном сроке",
  trial_max: "До на испытательном сроке",
  same: "Та же оплата",
  cash: "Денежная оплата",
  terms: "Условия",
  no_guarantee: "Нет гарантированной оплаты",
  fixed: "Фиксированная оплата",
  hourly: "Почасовая оплата",
  regular: "Регулярная оплата",
  result: "За результат",
  equity: "Доля в проекте",
  revenue: "Доля будущей выручки",
  unpaid: "Без оплаты",
  position: "Должность",
  skills: "Навыки",
  summary: "Описание",
  direction: "Направление",
  name: "Название",
  description: "Описание",
  specialization: "Специализация",
  job: "Вакансия",
  startup: "Стартап",
  independent: "Проект",
  role: "Роль",
  net: "После налогов",
  gross: "До налогов",
  full: "Полная занятость",
  remote: "Удалённо",
  none: "Отсутствует",
  paid: "Оплачивается",
  true: "Да",
  false: "Нет",
};
export const title = (s: string) => labels[s] ?? s;
export const categoryTitle = (kind: string, category: string) =>
  kind === "team" && category === "fake" ? "Фиктивная команда" : title(category);
export const date = (s: string) => new Date(s).toLocaleString("ru-RU");
const common = ["inaccurate", "fraud", "spam", "abuse", "privacy", "other"];
export const categories: Record<string, string[]> = {
  external: ["fake", "pay", "selection", "assignment", "rights", ...common],
  offer: ["fake", "pay", "selection", "assignment", "rights", ...common],
  resume: ["rights", ...common],
  team: ["fake", "rights", ...common],
  portfolio_case: ["rights", ...common],
  interaction: ["pay", "selection", "assignment", "fake", ...common],
  participant: ["pay", "selection", "assignment", ...common],
};
export type RequestRow = {
  id: string;
  kind: string;
  target_kind: string;
  target: string;
  status: string;
  category: string;
  scope: string;
  revision: number;
  created_at: string;
  updated_at: string;
};
export type Limit = {
  id: string;
  request_id?: string;
  kind: string;
  target_kind: string;
  target: string | null;
  reason: string;
  starts_at: string;
  ends_at: string | null;
  cancelled_at: string | null;
};
export type EventRow = {
  id: number;
  action: string;
  status: string | null;
  reason?: string;
  occurred_at: string;
  request_id?: string;
  actor?: number;
  limit_id?: string;
};
export type Page<T> = { items: T[]; more: boolean; page: number };
export type Detail = RequestRow & {
  messages: { body: string; created_at: string }[];
  history: EventRow[];
  measures?: Limit[];
  restriction?: Limit;
  team?: { kind: string; name: string };
  material?: Record<string, unknown>;
  evidence?: {
    original: Record<string, unknown>;
    current: Record<string, unknown>;
    events: { kind: string; actor: string; created_at: string }[];
  };
};
export type TeamInfo = {
  communication?: {
    days: number;
    total: number;
    decision_pct: number;
    processed_pct: number;
    missed_pct: number;
    median_hours: number | null;
    agreement_pct: number | null;
    agreements: number;
  } | null;
  limits: Limit[];
  verification: { id?: string; status: string; scope?: string };
  own: boolean;
  metrics: {
    received: number;
    finished: number;
    cooperations: number;
    sufficient: boolean;
    response_pct: number | null;
    timely_pct: number | null;
    median_hours: number | null;
  };
};
