import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildReview } from "./build.mjs";

const file = await buildReview("test-results/ui-fix");
const browser = await chromium.launch(
  process.env.UI_FIX_CHROME ? { executablePath: process.env.UI_FIX_CHROME } : {},
);
const pg = await browser.newPage({
  viewport: { width: 390, height: 844 },
  reducedMotion: "reduce",
});
const errors = [];
pg.on("pageerror", (e) => errors.push(String(e)));
const btn = (name) => pg.getByRole("button", { name, exact: true });
try {
  await pg.goto(pathToFileURL(file).href);
  for (const theme of ["Светлая", "Тёмная"]) {
    await btn(theme).click();
    await btn("Запросы").click();
    await btn("Входящие").click();
    await expect(pg.locator(".comm-row")).toHaveCount(1);
    await expect(pg.locator(".comm-row")).toContainText("Ожидает вашего ответа");
    await btn("Исходящие").click();
    await expect(pg.locator(".comm-row")).toHaveCount(1);
    await pg.getByLabel("Поиск по чатам").fill("нет такого запроса");
    await expect(pg.getByText("Ничего не найдено")).toBeVisible();
    await pg.getByLabel("Поиск по чатам").fill("");
    await pg.locator(".comm-load").click();
    const limit = pg.getByRole("spinbutton");
    await limit.fill("0");
    await expect(btn("Сохранить")).toBeDisabled();
    await limit.fill("9");
    await btn("Увеличить").click();
    await expect(limit).toHaveValue("10");
    await pg.getByRole("switch", { name: "Приостановить новые обращения" }).check();
    await pg.screenshot({ path: resolve(dirname(file), "playground-sheet-" + theme + ".png") });
    await btn("Сохранить").click();
    await expect(pg.locator(".comm-load")).toContainText("из 10");
    for (const width of [320, 360, 390, 430, 1024]) {
      await pg.setViewportSize({ width, height: width === 320 ? 500 : 820 });
      assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await pg.setViewportSize({ width: 390, height: 844 });
    await pg.screenshot({
      path: resolve(dirname(file), "playground-" + theme + ".png"),
      fullPage: true,
    });
  }
  await btn("Все").click();
  await pg.locator(".comm-row").filter({ hasText: "Аудит очереди обращений" }).click();
  await expect(pg.getByRole("heading", { name: "Студия процессов" })).toBeVisible();
  await pg.getByLabel("Сообщение", { exact: true }).fill("Подготовлю пример.");
  await pg.getByRole("button", { name: "Отправить сообщение", exact: true }).click();
  await expect(pg.getByText("Подготовлю пример.", { exact: true })).toBeVisible();
  await pg.locator(".pg-header a").click();
  for (const kind of ["Резюме", "Кейс"]) {
    const card = pg
      .locator(".pg-card")
      .filter({ has: pg.getByRole("heading", { name: kind, exact: true }) });
    await card.getByRole("link", { name: "Открыть черновик" }).click();
    await expect(pg.getByText("Шаг 1 из 5")).toBeVisible();
    for (let step = 2; step <= 5; step++) {
      if (kind === "Кейс" && step === 5)
        await pg
          .getByLabel("Полученный результат", { exact: true })
          .fill("Повторные обращения прекратились.");
      await btn("Далее").click();
      await expect(pg.getByText("Шаг " + step + " из 5")).toBeVisible();
      if (step === 3) {
        await pg.reload();
        await expect(pg.getByText("Шаг 3 из 5")).toBeVisible();
      }
    }
    await btn("Завершить создание").click();
    await btn(kind === "Резюме" ? "Условия работы" : "Основное").click();
    const field = pg.getByLabel(kind === "Резюме" ? "Город" : "Название кейса", { exact: true });
    const text = kind === "Резюме" ? "Самара" : "Замеры после внедрения";
    await field.fill(text);
    await btn("Сохранить изменения").click();
    await pg.reload();
    await expect(field).toHaveValue(text);
    await pg.locator(".pg-header a").click();
  }
  const card = pg
    .locator(".pg-card")
    .filter({ has: pg.getByRole("heading", { name: "Резюме", exact: true }) });
  await card.getByRole("button", { name: "По разделам" }).click();
  await btn("Прикреплённые кейсы").click();
  await pg.getByRole("link", { name: "Работы в резюме" }).click();
  await btn("Прикрепить · Поддержка без повторов").click();
  await btn("Сохранить подборку").click();
  await expect(pg.getByText("Связи сохранены.")).toBeVisible();
  await pg.reload();
  await expect(btn("Открепить")).toBeVisible();
  assert.deepEqual(errors, []);
  console.log(
    "Playground OK · two themes, five viewports, load, filters, both creations, reload and section saves.",
  );
} finally {
  await browser.close();
}
