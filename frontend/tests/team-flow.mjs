import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function exerciseTeams(page, directory, visitAsOther) {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const nav = (name) => page.getByRole("navigation").getByRole("link", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(directory, name + ".png"), animations: "disabled" });
  };
  async function confirmAction(control, message, accept) {
    const decision = page.waitForEvent("dialog").then(async (dialog) => {
      assert.equal(dialog.type(), "confirm");
      assert.match(dialog.message(), message);
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    });
    await Promise.all([decision, control.click()]);
  }
  const upload = {
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
      "base64",
    ),
  };
  await mkdir(directory, { recursive: true });
  await nav("Найм").click();
  await heading("Для найма нужна команда").waitFor();
  await link("Создать команду").click();
  await btn("Организация").waitFor();
  await shot("create");
  await btn("Организация").click();
  await field("Название").fill("Студия Точка");
  await field("Направление деятельности").fill("Дизайн цифровых продуктов");
  await field("Краткое описание").fill(
    "Исследуем, как люди пользуются сервисами, и проектируем понятные интерфейсы.",
  );
  await field("Местоположение").fill("Казань");
  await field("Отрасль").fill("Дизайн");
  await field("Год основания").fill("2021");
  await field("Юридическое наименование").fill("Студия Точка");
  await field("Размер команды").fill("8 человек");
  await field("Сайт").fill("https://example.org");
  await confirmAction(link("← Команды"), /без сохранения/, false);
  assert.equal(await field("Название").inputValue(), "Студия Точка");
  await field("Загрузить логотип").setInputFiles(upload);
  await page.getByRole("img", { name: "Логотип команды" }).waitFor();
  await field("Заменить логотип").setInputFiles(upload);
  await btn("Удалить логотип").click();
  await page.getByText("Логотип удалён.").waitFor();
  await btn("Сохранить").click();
  await page.getByText("Изменения сохранены.").waitFor();
  await page.reload();
  await field("Название").waitFor();
  assert.equal(await field("Название").inputValue(), "Студия Точка");
  await shot("editor");
  await btn("Предпросмотр").click();
  await heading("Студия Точка").waitFor();
  await link("← Команды").click();
  await heading("Студия Точка").waitFor();
  const org = await field("Активная команда").inputValue();
  await btn("Опубликовать").click();
  await link("Открыть опубликованную страницу").waitFor();
  await shot("manage");
  await link("Открыть опубликованную страницу").click();
  await heading("Студия Точка").waitFor();
  const publicAddress = page.url();
  await shot("page");
  if (visitAsOther) await visitAsOther(publicAddress, true);
  await btn("← Назад").click();
  await btn("Снять с публикации").click();
  await btn("Опубликовать").waitFor();
  if (visitAsOther) await visitAsOther(publicAddress, false);
  await link("Создать ещё команду").click();
  await btn("Стартап").click();
  await field("Название").fill("Пульс");
  await field("Цель").fill("Упростить запись к специалистам");
  await field("Стадия").selectOption("mvp");
  await field("Продукт или идея").fill("Сервис записи");
  await btn("Сохранить").click();
  await page.getByText("Изменения сохранены.").waitFor();
  await link("← Команды").click();
  await heading("Пульс").waitFor();
  await btn("Опубликовать").click();
  await page
    .getByRole("alert")
    .filter({ hasText: /Укажите/ })
    .waitFor();
  await link("Создать ещё команду").click();
  await btn("Независимый проект").click();
  await field("Название").fill("Мастерская");
  await field("Цель").fill("Собрать мастерскую");
  await field("Стадия").selectOption("forming");
  await field("Описание проекта").fill("Открытая мастерская");
  await btn("Сохранить и посмотреть").click();
  await heading("Мастерская").waitFor();
  await link("← Команды").click();
  await heading("Мастерская").waitFor();
  await field("Активная команда").selectOption(org);
  await heading("Студия Точка").waitFor();
  await nav("Найм").click();
  await heading("Студия Точка").waitFor();
  await btn("Ищу работу").click();
  await btn("Ищу специалистов").click();
  await heading("Студия Точка").waitFor();
  await page.reload();
  await heading("Студия Точка").waitFor();
  await nav("Команда").click();
  await btn("В архив").click();
  await btn("Восстановить").waitFor();
  await nav("Найм").click();
  await page.getByText(/Команда в архиве/).waitFor();
  await nav("Команда").click();
  await btn("Восстановить").click();
  await btn("Опубликовать").waitFor();
  await confirmAction(btn("Удалить"), /Удалить команду/, false);
  await heading("Студия Точка").waitFor();
  await confirmAction(btn("Удалить"), /Удалить команду/, true);
  await heading("Пульс").waitFor();
  await nav("Найм").click();
  await heading("Пульс").waitFor();
  console.log(
    "M4: all team types, owner controls, logo, draft reopen, publication, archive and persistent hiring context passed",
  );
}
