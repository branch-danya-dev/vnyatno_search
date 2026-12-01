import { useCallback, useEffect, useRef, useState } from "react";
import { problem, usePrivateRequest } from "../api/private";
import type { OfferHit, Page } from "../offer/model";
import type { ResumePage } from "../resume/Preview";

export type Side = "candidate" | "employer";
export type Snapshot = Page & { id: string; revision: number };
export const states = {
  pending: "Ожидает ответа",
  reviewing: "На рассмотрении",
  discussion: "В обсуждении",
  declined: "Получен отказ",
  withdrawn: "Отозвано",
  completed: "Сотрудничество состоялось",
  closed: "Завершено без сотрудничества",
};
export const actionNames = {
  review: "Взять на рассмотрение",
  accept: "Подтвердить интерес",
  decline: "Отказать",
  withdraw: "Отозвать",
  complete: "Подтвердить сотрудничество",
  close: "Завершить без сотрудничества",
};
export type Action = keyof typeof actionNames;
export interface Row extends Pick<OfferHit, "kind" | "salary" | "title" | "team_name"> {
  id: string;
  offer_id: string;
  team_id: string;
  resume_id: string;
  direction: "application" | "invitation";
  status: keyof typeof states;
  version: number;
  actions: Action[];
  message: string;
  created_at: string;
  updated_at: string;
  payments: OfferHit["payments"] | null;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  expected_salary: number | null;
  currency: string | null;
  tax: string | null;
  salary_period: string | null;
  skills: string[] | null;
  no_experience: boolean | null;
  experience_months: number | null;
  unread: number;
  due_at: string | null;
  first_response_at: string | null;
  reply_time: string;
  overdue: boolean | null;
  offer_status: string;
  candidate_confirmed: boolean;
  employer_confirmed: boolean;
}
export interface Detail extends Row {
  side: Side;
  original: Snapshot;
  current: Snapshot | null;
  resume: ResumePage | null;
  public_resume: boolean;
  contacts: { side: Side; username: string }[];
  history: {
    id: number;
    actor: Side;
    kind: string;
    status: keyof typeof states;
    note: string;
    created_at: string;
  }[];
}
export interface Counts {
  unread: number;
  items?: {
    offer_id: string;
    new: number;
    reviewing: number;
    discussion: number;
    invitations: number;
    unread: number;
  }[];
}
export const date = (v: string) => new Date(v).toLocaleString("ru-RU");
export const endpoint = "/api/v1/interactions";
export const json = (method: string, body: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export function useRead<T>(url: string | null, retainOnRefresh = false) {
  const request = usePrivateRequest();
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((x) => x + 1), []);
  const [result, set] = useState<{
    url: string;
    source: typeof request;
    data?: T;
    error?: string;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry the same URL on explicit refresh.
  useEffect(() => {
    if (!request || !url) return;
    const c = new AbortController();
    if (!retainOnRefresh) set(null);
    request(url, { signal: c.signal })
      .then((data: T) => {
        if (!c.signal.aborted) set({ url, source: request, data });
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ url, source: request, error: problem(e) });
      });
    return () => c.abort();
  }, [request, url, tick, retainOnRefresh]);
  useEffect(() => {
    const focus = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", focus);
    return () => document.removeEventListener("visibilitychange", focus);
  }, [refresh]);
  return {
    data: result?.url === url && result.source === request ? result.data : undefined,
    error: result?.url === url && result.source === request ? result.error : undefined,
    refresh,
    request,
  };
}
export function useSubmit() {
  const lock = useRef(false);
  const [busy, working] = useState(false),
    [error, fail] = useState("");
  const run = async (op: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    working(true);
    fail("");
    try {
      await op();
    } catch (e) {
      fail(problem(e));
    } finally {
      lock.current = false;
      working(false);
    }
  };
  return { run, busy, error };
}
export function expected(
  sum: number | null,
  currency: string | null,
  tax: string | null,
  period: string | null,
) {
  return sum === null
    ? "Ожидания по оплате не указаны"
    : [
        sum.toLocaleString("ru-RU"),
        currency,
        period && `/ ${period}`,
        tax === "net" ? "после налогов" : "до налогов",
      ]
        .filter(Boolean)
        .join(" ");
}
