import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { grantReviewPeriod } from "./profile-fixture.mjs";

export async function exerciseResume(page, directory, owner) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  await mkdir(directory, { recursive: true });
  await page.getByText("У вас пока нет резюме.").waitFor();
  grantReviewPeriod(owner);
  await button("Создать резюме").click();
  await field("Имя").fill("Анна");
  await field("Фамилия").fill("Соколова");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("link", { name: "← Мои резюме" }).click();
  assert.equal(await field("Фамилия").inputValue(), "Соколова");
  await field("Желаемая должность").fill("Сервис-менеджер");
  await field("Профессиональная специализация").fill("Сопровождение ИТ-сервисов");
  await field("Уровень квалификации").fill("Специалист");
  await button("Далее").click();
  await field("О себе").fill(
    "Анализирую обращения пользователей и помогаю команде улучшать сервис.",
  );

  await button("Добавить место работы").click();
  await field("Организация").fill("Сервисная команда");
  await field("Должность").fill("Координатор");
  await field("Начало работы").fill("2022-01");
  await field("Окончание работы").fill("2023-12");
  await field("Обязанности").fill("Координация обращений");
  await field("Достижения и результаты").fill("Внедрила единый порядок эскалации.");
  await field("Навыки, по одному на строке").fill("SQL\nУправление сервисом");
  await button("Далее").click();
  await field("Город").fill("Казань");
  await field("Полная занятость").check();
  await field("Проектная работа").check();
  await field("Удалённо").check();
  await field("Гибрид").check();
  await field("Готовность к переезду").selectOption("true");
  await button("Далее").click();
  await button("Добавить образование").click();
  await field("Учебное заведение").fill("Университет");
  await field("Специальность").fill("Информатика");
  await field("Уровень образования").fill("Бакалавриат");
  await field("Год окончания").fill("2021");
  await button("Добавить язык").click();
  await field("Язык").fill("Английский");
  await field("Уровень владения").fill("B2");
  await field("Сертификаты, по одному на строке").fill("ITIL Foundation");
  await field("Ссылки HTTP или HTTPS, по одной на строке").fill("https://example.org/case");
  await field("Дополнительные сведения").fill("Открыта к проектной работе.");
  await button("Сохранить черновик").click();
  await page.getByText("Изменения сохранены.").waitFor();
  await page.reload();
  await field("Уровень владения").waitFor();
  assert.equal(await field("Уровень владения").inputValue(), "B2");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(directory, "editor.png"), animations: "disabled" });
  await button("Далее").click();
  await page.getByRole("heading", { name: "Сервис-менеджер", exact: true }).waitFor();
  await page.getByText("Общий стаж: 2 г. 0 мес.").waitFor();
  await page.getByRole("link", { name: "https://example.org/case" }).waitFor();
  await page.getByText("Английский — B2").waitFor();
  await page.screenshot({ path: path.join(directory, "preview.png"), animations: "disabled" });
  await page.getByRole("link", { name: "← Мои резюме" }).click();
  const card = page.locator(".resume-card").first();
  const act = async (name) => {
    await card.getByRole("button", { name: "Управление резюме" }).click();
    await page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
  };
  await act("Опубликовать");
  await card.getByText("Опубликовано", { exact: true }).waitFor();
  await act("Снять с публикации");
  await card.getByText("Черновик", { exact: true }).waitFor();
  await act("В архив");
  await card.getByText("В архиве", { exact: true }).waitFor();
  await act("Восстановить");
  await card.getByText("Черновик", { exact: true }).waitFor();
  await act("Дублировать");
  await page.getByRole("heading", { name: "Редактор резюме" }).waitFor();
  await page.getByRole("link", { name: "← Мои резюме" }).click();
  await page.getByRole("button", { name: "Список резюме" }).waitFor();
  page.once("dialog", (d) => d.accept());
  await act("Удалить");
  await page.getByRole("button", { name: "Список резюме" }).waitFor({ state: "detached" });
  console.log(
    "M3: eight sections, guarded navigation, reopened draft, private preview and lifecycle through the production UI",
  );
}
