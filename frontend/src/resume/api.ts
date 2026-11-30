import { useMemo } from "react";
import { useAccount } from "../api/session";
import type { Action, Resume, ResumeData, Summary } from "./model";

function client(token: string, expire: () => void) {
  const base = "/api/v1/me/resumes";
  async function request(path: string, init: RequestInit = {}, photo = false) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(base + path, { ...init, headers, cache: "no-store" });
    if (!res.ok) {
      if (res.status === 401) expire();
      const problem = await res.json().catch(() => null);
      throw new Error(
        problem?.error?.message ||
          (res.status === 413
            ? "Файл слишком большой."
            : "Не удалось выполнить запрос. Повторите попытку."),
      );
    }
    if (res.status === 204) return;
    return photo ? res.blob() : res.json();
  }
  const url = (id: string) => `/${encodeURIComponent(id)}`;
  const version = (v: number) => `?version=${v}`;
  return {
    list: (signal: AbortSignal): Promise<Summary[]> => request("", { signal }),
    create: (): Promise<Resume> => request("", { method: "POST" }),
    get: (id: string, signal: AbortSignal): Promise<Resume> => request(url(id), { signal }),
    save: (row: Summary, data: ResumeData): Promise<Resume> =>
      request(url(row.id) + version(row.revision), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }),
    action: (r: Summary, a: Action): Promise<Resume> =>
      request(`${url(r.id)}/actions/${a}${version(r.revision)}`, { method: "POST" }),
    remove: (r: Summary) =>
      request(url(r.id) + version(r.revision) + "&confirm=true", { method: "DELETE" }),
    photo: (id: string, signal: AbortSignal): Promise<Blob> =>
      request(url(id) + "/photo", { signal }, true),
    setPhoto: (r: Summary, file: File | null): Promise<Resume> =>
      request(
        url(r.id) + "/photo" + version(r.revision),
        file
          ? { method: "PUT", body: file, headers: { "Content-Type": file.type } }
          : { method: "DELETE" },
      ),
  };
}
export type ResumeClient = ReturnType<typeof client>;
export function useResumeClient() {
  const account = useAccount();
  const token = account?.session.access_token;
  const expire = account?.expire;
  return useMemo(() => (token && expire ? client(token, expire) : null), [token, expire]);
}
export function problem(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось связаться с сервером.";
}
