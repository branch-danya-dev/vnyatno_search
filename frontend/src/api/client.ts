import type { Session } from "./session";

export class ApiError extends Error {}

export async function verifyTelegram(initData: string, signal: AbortSignal): Promise<Session> {
  const response = await fetch("/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ init_data: initData }),
    cache: "no-store",
    signal,
  });
  if (response.status === 401)
    throw new ApiError(
      "Срок входа истёк или данные недействительны. Откройте приложение заново в Telegram.",
    );
  if (response.status >= 500) {
    const problem = await response.json().catch(() => null);
    if (problem?.error?.code === "account_unavailable")
      throw new ApiError("Сервис аккаунтов временно недоступен. Попробуйте ещё раз.");
    throw new ApiError("Сервер входа временно недоступен. Попробуйте ещё раз.");
  }
  const result = response.ok ? await response.json().catch(() => null) : null;
  if (
    result?.verified !== true ||
    typeof result.account_id !== "string" ||
    !/^[1-9][0-9]*$/.test(result.account_id) ||
    typeof result.access_token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(result.access_token) ||
    typeof result.participant?.display_name !== "string" ||
    !result.participant.display_name ||
    !Number.isSafeInteger(result.expires_in) ||
    result.expires_in <= 0
  ) {
    throw new ApiError("Не удалось подтвердить вход через Telegram.");
  }
  return result;
}
