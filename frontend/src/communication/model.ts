import { useEffect } from "react";
import type { Mode } from "../navigation/sections";
export const root = "/api/v1/communication";
export type Origin = "offer" | "resume" | "case" | "team";
export const origins = { offer: "Предложение", resume: "Резюме", case: "Кейс", team: "Команда" };
export const labels: Record<string, string> = {
  pending: "Ожидает ответа",
  renewed: "Предложено возобновить общение",
  reconfirm: "Нужно подтверждение отправителя",
  active: "Запрос принят",
  answered: "Дан разовый ответ",
  declined: "Неактуально",
  withdrawn: "Запрос отозван",
  closed: "Общение завершено",
  blocked: "Общение завершено",
  reported: "Обращение передано модератору",
  later: "Предложен новый срок",
  expired: "Ответ не получен",
  reminder: "Приближается срок рассмотрения",
  agreement_proposed: "Предложен следующий шаг",
  agreement_confirm: "Договорённость подтверждена",
  agreement_done: "Договорённость выполнена",
  agreement_cancel: "Договорённость отменена",
  agreement_reschedule: "Предложен другой срок",
  proposed: "Предложена",
  confirmed: "Подтверждена",
  done: "Выполнена",
  cancelled: "Отменена",
};
export type Source = {
  id: string;
  kind: Origin;
  title: string;
  summary: string;
  path: string | null;
  own?: boolean;
};
export type Row = {
  id: string;
  state: string;
  due: string;
  updated: string;
  incoming: boolean;
  formal: boolean;
  formal_pending: boolean;
  formal_active: boolean;
  interaction: string | null;
  peer: string;
  representative: string;
  title: string;
  last_message: string;
  unread: number;
};
export type Index = { items: Row[]; more: boolean };
export type Capacity = {
  team: { id: string; name: string } | null;
  capacity: {
    used: number;
    slots: number;
    paused: boolean;
    pending: number;
    active: number;
    overdue: number;
    min_slots: number;
    max_slots: number;
  } | null;
};
export type Agreement = {
  id: string;
  title: string;
  description: string;
  due: string;
  change_due: string | null;
  proposed_change: boolean;
  mine: boolean;
  responsible: boolean;
  overdue: boolean;
  state: string;
  revision: number;
};
export type Room = {
  id: string;
  mode: Mode;
  state: string;
  incoming: boolean;
  due: string;
  extended: boolean;
  overdue: boolean;
  context: Source;
  peer: { name: string; team: string | null };
  interaction: string | null;
  agreements: Agreement[];
  last_read: number;
  muted: boolean;
};
export type Msg = { id: number; body: string; kind: string; mine: boolean; created: string };
export type Batch = { items: Msg[]; more: boolean };
export function usePolling(refresh: () => void, delay = 4000) {
  useEffect(() => {
    const run = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setInterval(run, delay);
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, [refresh, delay]);
}
export function localDate(value: string) {
  return new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
