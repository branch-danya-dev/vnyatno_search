import { ApiError } from "../api/client";
import type { Profile, ProfileResult } from "./model";

export async function requestProfile(
  initData: string,
  options: { value?: Profile; signal?: AbortSignal } = {},
): Promise<ProfileResult> {
  const headers = new Headers({ Authorization: `tma ${initData}` });
  if (options.value) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch("/api/v1/me/profile", {
      method: options.value ? "PUT" : "GET",
      headers,
      cache: "no-store",
      body: options.value ? JSON.stringify(options.value) : undefined,
      signal: options.signal,
    });
  } catch (reason) {
    if (options.signal?.aborted) throw reason;
    throw new ApiError("Не удалось связаться с сервером. Проверьте соединение и повторите.");
  }
  if (response.status === 401)
    throw new ApiError("Откройте приложение заново из личного чата с ботом.");
  if (response.status === 422) throw new ApiError("Проверьте значения полей и повторите.");
  if (!response.ok) throw new ApiError("Профиль временно недоступен. Повторите попытку.");
  return response.json();
}
