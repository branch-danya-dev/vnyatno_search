import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const records = "test-results/m8-records.json";
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "test-results/m8/" + name + ".png", animations: "disabled" });
}
async function apiFor(origin, launch) {
  const res = await fetch(origin + "/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ init_data: launch }),
  });
  assert.equal(res.status, 200);
  const { access_token } = await res.json();
  return (path) =>
    fetch(origin + "/api/v1" + path, { headers: { Authorization: "Bearer " + access_token } });
}
async function basic(page, origin, title, direction) {
  await page.goto(origin + "/work/profile");
  await page.getByRole("button", { name: /^Кейсы/ }).click();
  await btn(page, "Добавить кейс").click();
  await field(page, "Название кейса").fill(title);
  await field(page, "Публичное имя автора").fill("Анна Ли");
  await field(page, "Направление").fill(direction);
  await field(page, "Краткое описание").fill(
    title === "Сроки решения заявок"
      ? "Исследование очереди обращений и проверка изменений процесса."
      : "Прототип отчёта для еженедельной встречи команды.",
  );
  await btn(page, "Далее").click();
  await field(page, "Ваша роль или вклад").fill("Автор исследования и материалов");
  await field(page, "Компетенции через запятую").fill("SQL,Аналитика");
  return page.url().split("/").at(-2);
}
async function block(page, kind) {
  await field(page, "Тип блока").selectOption(kind);
  await btn(page, "Добавить блок").click();
}
async function stage(page, name, description) {
  await block(page, "stage");
  const s = page
    .locator("section.case-edit-block")
    .filter({ has: page.getByLabel("Название этапа", { exact: true }) })
    .last();
  await field(s, "Название этапа").fill(name);
  await field(s, "Описание этапа").fill(description);
  return s;
}
async function save(page) {
  await page.getByRole("button", { name: /^Сохранить (черновик|изменения)$/ }).click();
  await page.getByText("Кейс сохранён.", { exact: true }).waitFor();
}
async function chart(page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 420;
    const c = canvas.getContext("2d");
    c.fillStyle = "#f1f1e9";
    c.fillRect(0, 0, 800, 420);
    c.fillStyle = "#26362d";
    c.font = "bold 37px sans-serif";
    c.fillText("Время решения заявок", 44, 75);
    c.font = "20px sans-serif";
    c.fillText("Пилотная группа · медиана, часы", 45, 117);
    for (const [name, n, y] of [
      ["До изменения", 12, 195],
      ["После", 8, 292],
    ]) {
      c.font = "21px sans-serif";
      c.fillStyle = "#26362d";
      c.fillText(name, 45, y);
      c.fillStyle = "#667d71";
      c.fillRect(45, y + 15, n * 48, 28);
      c.fillStyle = "#26362d";
      c.fillText(String(n) + " ч", 60 + n * 48, y + 37);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(data, "base64");
}
export async function exercisePortfolio(candidate, employer, origin, ca, em) {
  await mkdir("test-results/m8", { recursive: true });
  candidate.on("dialog", (d) => d.accept());
  const a = await apiFor(origin, ca),
    b = await apiFor(origin, em);
  const cvs = await (await a("/me/resumes")).json(),
    cv = cvs.find((r) => r.status === "published");
  assert.ok(cv);
  const analytic = await basic(candidate, origin, "Сроки решения заявок", "Сервисная аналитика");
  await block(candidate, "text");
  await field(candidate, "Текст блока").fill("Изучили обращения двух линий поддержки.");
  await block(candidate, "text");
  const extra = candidate.getByRole("region", { name: "Текст 2", exact: true });
  await field(extra, "Текст блока").fill("Промежуточная заметка");
  await btn(extra, "Удалить блок").click();
  await btn(candidate, "Далее").click();
  await btn(candidate, "Далее").click();
  await stage(candidate, "Диагностика", "Проверили очереди и регламент передачи.");
  const last = await stage(candidate, "Пилот", "Сравнили медиану времени решения.");
  await field(last, "Материал этапа").selectOption("metric");
  await btn(last, "Добавить материал этапа").click();
  await field(last, "Название показателя").fill("Сокращение времени");
  await field(last, "Значение").fill("−34");
  await field(last, "Единица измерения").fill("%");
  const stageAt = (n) => candidate.getByRole("region", { name: "Этап " + n, exact: true });
  await btn(stageAt(3).locator(":scope > .record-actions"), "Выше").click();
  assert.equal(await field(stageAt(2), "Название этапа").inputValue(), "Пилот");
  await btn(stageAt(2).locator(":scope > .record-actions"), "Ниже").click();
  await save(candidate);
  await field(candidate, "Название показателя").scrollIntoViewIfNeeded();
  await shot(candidate, "01-editor");
  await btn(candidate, "Далее").click();
  await btn(candidate, "Опубликовать").click();
  await btn(candidate, "Снять с публикации").waitFor();
  await candidate.goto(origin + "/work/profile");
  const cvCard = candidate.locator("article.resume-card").filter({ hasText: "Опубликовано" });
  await cvCard.getByRole("link", { name: /Прикреплено кейсов/ }).click();
  await btn(candidate, "Прикрепить · Сроки решения заявок").click();
  await btn(candidate, "Сохранить подборку").click();
  await candidate.getByText("Связи сохранены.", { exact: true }).waitFor();
  await employer.goto(origin + "/hire/specialists");
  await employer.getByRole("heading", { name: "Сервис-менеджер", exact: true }).click();
  await btn(employer, "Портфолио").click();
  await link(employer, "Сроки решения заявок").waitFor();
  await shot(employer, "02-resume-portfolio");
  await link(employer, "Сроки решения заявок").click();
  await employer.getByText("−34 %", { exact: true }).waitFor();
  await employer
    .getByRole("heading", { name: "Диагностика", exact: true })
    .scrollIntoViewIfNeeded();
  await shot(employer, "03-analytical-case");
  await link(employer, "Сервис-менеджер").click();
  await link(employer, "Пригласить").click();
  await field(employer, "Предложение").selectOption({ label: "Сервис-менеджер" });
  await btn(employer, "Отправить приглашение").click();
  await employer.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  const interaction = employer.url().split("/").pop();
  const previous = JSON.parse(await readFile("test-results/m7-history.json", "utf8"));
  await employer.goto(origin + "/interactions/" + previous.application);
  await btn(employer, "Портфолио кандидата").click();
  await link(employer, "Сроки решения заявок").waitFor();
  const visual = await basic(candidate, origin, "Визуальный отчёт", "Информационный дизайн");
  await btn(candidate, "Далее").click();
  await field(candidate, "Загрузить материал").setInputFiles({
    name: "report.png",
    mimeType: "image/png",
    buffer: await chart(candidate),
  });
  await candidate.getByText("Материал загружен. Выберите его в блоке или обложке.").waitFor();
  await field(candidate, "Обложка").selectOption({ index: 1 });
  await block(candidate, "image");
  await field(candidate, "Файл изображения").selectOption({ index: 1 });
  await btn(candidate, "Далее").click();
  await stage(candidate, "Эскиз", "Согласованы шкала и сетка отчёта.");
  await save(candidate);
  await btn(candidate, "Далее").click();
  await btn(candidate, "Опубликовать").click();
  await btn(candidate, "Снять с публикации").waitFor();
  await candidate.getByRole("button", { name: /^Этапы работы/ }).click();
  await stage(candidate, "Проверка прототипа", "Проверили читаемость с руководителями.");
  await save(candidate);
  await employer.goto(origin + "/hire/specialists");
  await btn(employer, "Кейсы").click();
  await field(employer, "Поиск по кейсам").fill("читаемость");
  await link(employer, "Визуальный отчёт").click();
  await employer.getByRole("heading", { name: "Проверка прототипа", exact: true }).waitFor();
  await employer.getByRole("img", { name: "Обложка кейса" }).waitFor();
  await shot(employer, "04-visual-case");
  await btn(employer, "Открыть изображение · Обложка кейса").click();
  await employer.getByRole("dialog").getByRole("img", { name: "Обложка кейса" }).waitFor();
  await btn(employer, "Закрыть").click();
  await link(employer, "Сервис-менеджер").click();
  await btn(employer, "Портфолио").click();
  await link(employer, "Визуальный отчёт").waitFor();
  const row = await (await b("/portfolio/cases/" + visual)).json(),
    asset = row.data.cover;
  assert.equal((await b("/portfolio/cases/" + visual + "/media/" + asset)).status, 200);
  await btn(candidate, "Снять с публикации").click();
  await btn(candidate, "Опубликовать").waitFor();
  await employer.reload();
  await btn(employer, "Портфолио").click();
  await link(employer, "Сроки решения заявок").waitFor();
  assert.equal(await link(employer, "Визуальный отчёт").count(), 0);
  await employer.goto(origin + "/portfolio/" + visual);
  await employer.getByRole("alert").waitFor();
  assert.equal((await b("/portfolio/cases/" + visual)).status, 404);
  assert.equal((await b("/portfolio/cases/" + visual + "/media/" + asset)).status, 404);
  await writeFile(records, JSON.stringify({ analytic, visual, asset, cv: cv.id, interaction }));
  console.log(
    "M8 A: analytical case, stages and metric, published resume collection, M7 invitation and application review passed",
  );
  console.log(
    "M8 B: uploaded image, protected viewer, ongoing case, additional stage, specialist case search, author resume and withdrawal passed",
  );
}
export async function verifyPortfolio(origin, ca, em) {
  const r = JSON.parse(await readFile(records, "utf8")),
    a = await apiFor(origin, ca),
    b = await apiFor(origin, em);
  assert.equal((await b("/portfolio/cases/" + r.analytic)).status, 200);
  assert.equal((await b("/interactions/" + r.interaction)).status, 200);
  assert.equal((await (await a("/me/portfolio/cases/" + r.visual)).json()).status, "draft");
  const path = "/portfolio/cases/" + r.visual + "/media/" + r.asset;
  assert.equal((await a(path)).status, 200);
  assert.equal((await b(path)).status, 404);
  assert.equal((await (await b("/resumes/" + r.cv + "/portfolio")).json()).items[0].id, r.analytic);
  console.log(
    "M8 restart: published case, resume binding, M7 invitation, private draft and image permissions survived",
  );
}
