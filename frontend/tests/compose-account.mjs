// Real production frontend, API and PostgreSQL; only the Telegram host SDK is supplied by CI.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

assert.equal(process.env.CI, "true");
const origin = "http://127.0.0.1:8080";
const user = { id: 8822, first_name: "Участник", last_name: "Проверки", language_code: "ru" };
const fields = new URLSearchParams({
  auth_date: String(Math.floor(Date.now() / 1000)),
  user: JSON.stringify(user),
});
const key = createHmac("sha256", "WebAppData").update(process.env.BOT_TOKEN).digest();
const check = [...fields].map(([k, v]) => k + "=" + v).join("\n");
fields.set("hash", createHmac("sha256", key).update(check).digest("hex"));
assert.equal((await fetch(origin + "/api/v1/me")).status, 401);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(fields.toString())},platform:"android",colorScheme:"light",
      ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}};`,
    }),
  );
  await page.goto(origin + "/work/profile");
  await page.getByRole("button", { name: "Продолжить" }).click({ timeout: 12000 });
  await page.getByText("Участник Проверки", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Заполнить профиль" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await mkdir("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/m2-profile.png" });
  await page.reload();
  await page.getByText("Участник Проверки", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Продолжить" }).count(), 0);
} finally {
  await browser.close();
}
