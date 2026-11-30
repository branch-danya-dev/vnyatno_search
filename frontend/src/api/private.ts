import { useMemo } from "react";
import { useAccount } from "./session";

function authenticated(token: string, expire: () => void) {
  return async function request(path: string, init: RequestInit = {}, photo = false) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(path, { ...init, headers, cache: "no-store" });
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
  };
}
export function usePrivateRequest() {
  const account = useAccount(),
    token = account?.session.access_token,
    expire = account?.expire;
  return useMemo(() => (token && expire ? authenticated(token, expire) : null), [token, expire]);
}
export type PrivateRequest = NonNullable<ReturnType<typeof usePrivateRequest>>;
export function problem(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось связаться с сервером.";
}
