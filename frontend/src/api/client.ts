export class ApiError extends Error {}

export async function verifyTelegram(initData: string, signal: AbortSignal): Promise<void> {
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
  if (!response.ok || (await response.json()).verified !== true) {
    throw new ApiError("Не удалось подтвердить вход через Telegram.");
  }
}
