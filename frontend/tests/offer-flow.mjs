import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function exerciseOffers(page, viewer, folder) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  const nav = (name) => page.getByRole("navigation").getByRole("link", { name, exact: true });
  async function section(name) {
    // Summary text nodes are their own interactive control.
    const el = page.locator("summary").filter({ hasText: new RegExp("^" + name + "$") });
    if (!(await el.evaluate((s) => s.parentElement.open))) await el.click();
  }
  async function shot(target, name) {
    await target.evaluate(() => document.fonts.ready);
    await target.screenshot({ path: path.join(folder, name + ".png"), animations: "disabled" });
  }
  await mkdir(folder, { recursive: true });
  // M4 left the startup active, with a saved goal and MVP stage.
  await nav("Команда").click();
  await heading("Пульс").waitFor();
  await link("Редактировать").click();
  await field("Направление деятельности").fill("Цифровые сервисы");
  await field("Краткое описание").fill("Сервисы для специалистов и команд.");
  await button("Сохранить").click();
  await page.getByText("Изменения сохранены.").waitFor();
  await link("← Команды").click();
  await button("Опубликовать").click();
  await link("Открыть опубликованную страницу").waitFor();
  await nav("Найм").click();
  const urls = [];
  for (const project of [false, true]) {
    const title = project ? "Дизайнер прототипа" : "Сервис-менеджер";
    await button("Создать предложение").click();
    await button(project ? "Проект" : "Работа").click();
    await field("Должность или роль").fill(title);
    await field("Профессиональное направление").fill(project ? "Дизайн" : "Сервисная поддержка");
    await field("Краткое описание").fill(
      project
        ? "Спроектировать и испытать прототип записи."
        : "Улучшать работу сервиса и координировать поддержку.",
    );
    if (project)
      await field("Ожидаемый результат проекта").fill(
        "Проверенный прототип и результаты испытаний.",
      );
    await section("Задачи и требования");
    await field("Необходимые компетенции").fill(
      project ? "Прототипирование" : "Управление инцидентами",
    );
    await field("Желательные компетенции").fill("Анализ данных");
    await section("Условия сотрудничества");
    await field("Занятость").selectOption(project ? "project" : "full");
    await field("Формат работы").selectOption("remote");
    await section("Вознаграждение");
    if (project) await field("Фиксированная оплата").check();
    await field("Гарантированная сумма от").fill(project ? "30000" : "120000");
    if (!project) await field("Гарантированная сумма до").fill("150000");
    await field("Валюта (RUB, USD…)").fill("RUB");
    if (project) await field("Единица расчёта или период").fill("за прототип");
    else await field("Период оплаты").selectOption("месяц");
    if (project) {
      await field("Доля будущей выручки").check();
      await field("Размер доли или механизм определения").fill(
        "2% выручки продукта за первый год.",
      );
    } else {
      await field("Налоги").selectOption("net");
      await field("Испытательный срок").selectOption("same");
      await field("Премии и переменные выплаты").fill(
        "Премия по итогам квартала отдельно от оклада.",
      );
    }
    await section("Этапы отбора");
    await field("Срок первого ответа").fill("Два рабочих дня");
    await button("Добавить этап").click();
    await field("Название этапа").fill("Знакомство с командой");
    await field("Цель этапа").fill("Обсудить задачи и опыт");
    await field("Длительность этапа").fill("30 минут");
    await field("Формат взаимодействия").fill("Видеовстреча");
    await section("Тестовое задание");
    await field("Вид тестового задания").selectOption(project ? "none" : "paid");
    if (!project) {
      for (const [name, value] of [
        ["Назначение задания", "Проверить подход"],
        ["Длительность задания", "1 час"],
        ["Описание задания", "Разбор сервисного кейса"],
        ["Условия оплаты задания", "Оплата за представленный разбор"],
        ["Сумма за задание", "2000"],
        ["Валюта задания", "RUB"],
      ])
        await field(name).fill(value);
    }
    await button("Сохранить").click();
    await page.getByText("Изменения сохранены.").waitFor();
    await page.reload();
    assert.equal(await field("Должность или роль").inputValue(), title);
    await shot(page, project ? "project-editor" : "job-editor");
    await button("Предпросмотр").click();
    await heading(title).waitFor();
    await link("← Найм").click();
    await field("Статус предложений").selectOption("draft");
    const ownerCard = page
      .locator("article.record-card")
      .filter({ has: heading(title) })
      .last();
    await ownerCard.getByRole("button", { name: "Опубликовать", exact: true }).click();
    await ownerCard.getByRole("link", { name: "Страница предложения" }).click();
    await viewer.goto(page.url());
    await viewer.getByRole("heading", { name: title, exact: true }).waitFor();
    if (project) await viewer.getByText(/Будущий доход не гарантирован/).waitFor();
    else await viewer.getByText(/120000–150000 RUB/).waitFor();
    assert.equal(await viewer.getByRole("link", { name: "Редактировать", exact: true }).count(), 0);
    urls.push(page.url());
    await shot(viewer, project ? "project-published" : "job-published");
    await button("← Назад").click();
  }
  await nav("Команда").click();
  await link("Открыть опубликованную страницу").waitFor();
  await button("Снять с публикации").click();
  await button("Опубликовать").waitFor();
  for (const url of urls) {
    await viewer.goto(url);
    await viewer.getByRole("alert").filter({ hasText: "Предложение недоступно" }).waitFor();
  }
  await nav("Найм").click();
  await field("Статус предложений").selectOption("paused");
  await heading("Сервис-менеджер").waitFor();
  await heading("Дизайнер прототипа").waitFor();
  console.log(
    "M5: both published pages, six editor sections, compensation, selection, assignment and private access after team withdrawal passed",
  );
}
