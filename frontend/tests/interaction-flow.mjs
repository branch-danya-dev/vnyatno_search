import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { exerciseResume } from "./resume-flow.mjs";

async function session(origin, signed) {
  const response = await fetch(origin + "/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ init_data: signed }),
  });
  assert.equal(response.status, 200);
  const { access_token } = await response.json();
  return async (path, method = "GET") => {
    const res = await fetch(origin + "/api/v1" + path, {
      method,
      headers: { Authorization: `Bearer ${access_token}` },
    });
    assert.equal(res.status, 200, path);
    return res.json();
  };
}
const records = "test-results/m7-history.json";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `test-results/m7/${name}.png`, animations: "disabled" });
}
export async function exerciseInteractions(candidate, employer, origin, launch) {
  await mkdir("test-results/m7", { recursive: true });
  await candidate.setViewportSize({ width: 390, height: 844 });
  await employer.setViewportSize({ width: 390, height: 844 });
  await candidate.goto(origin + "/work/feed");
  await heading(candidate, "Сервис-менеджер").click();
  await link(candidate, "Откликнуться").click();
  await link(candidate, "Создать или дополнить резюме").click();
  await exerciseResume(candidate, "test-results/m7-setup", 8823);
  await link(candidate, "Вернуться к отклику").click();
  await candidate.getByLabel("Резюме для отправки").waitFor();
  await button(candidate, "Предпросмотр резюме").click();
  await heading(candidate, "Образование").waitFor();
  await button(candidate, "Скрыть резюме").click();
  await candidate.getByLabel("Сообщение (по желанию)").fill("Готова обсудить задачи команды.");
  await shot(candidate, "01-application");
  await button(candidate, "Подтвердить отправку отклика").click();
  await candidate.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  const application = candidate.url().split("/").pop();
  await employer.goto(origin + "/hire/hiring?status=published");
  const card = employer
    .locator("article.record-card")
    .filter({ has: heading(employer, "Сервис-менеджер") })
    .last();
  await card.getByText(/Новые отклики: 1/).waitFor();
  await card.getByRole("link", { name: "Кандидаты", exact: true }).click();
  await employer.getByText("Готова обсудить задачи команды.", { exact: true }).waitFor();
  await shot(employer, "02-candidates");
  await link(employer, "Открыть взаимодействие").click();
  await employer.getByText("Открыть переданную версию резюме", { exact: true }).click();
  await heading(employer, "Образование").waitFor();
  await button(employer, "Взять на рассмотрение").click();
  await employer.getByText("На рассмотрении", { exact: true }).first().waitFor();
  await button(employer, "Подтвердить интерес").click();
  await heading(employer, "Обмен контактами").waitFor();
  await employer.getByLabel("Ваш Telegram username").fill("demo_employer");
  await button(employer, "Передать мой контакт").click();
  await employer.getByText("Ваш переданный контакт · @demo_employer", { exact: true }).waitFor();
  await candidate.reload();
  await link(candidate, "Открыть Telegram · @demo_employer").waitFor();
  await candidate.getByLabel("Ваш Telegram username").fill("demo_candidate");
  await button(candidate, "Передать мой контакт").click();
  await candidate.getByText("Ваш переданный контакт · @demo_candidate", { exact: true }).waitFor();
  await heading(candidate, "Обмен контактами").scrollIntoViewIfNeeded();
  await shot(candidate, "03-consent");
  await button(candidate, "Подтвердить сотрудничество").click();
  await candidate.getByText(/Одна сторона подтвердила/).waitFor();
  await employer.reload();
  await link(employer, "Открыть Telegram · @demo_candidate").waitFor();
  await button(employer, "Подтвердить сотрудничество").click();
  await employer.locator("strong").filter({ hasText: "Сотрудничество состоялось" }).waitFor();
  assert.equal(await employer.getByRole("link", { name: /Открыть Telegram/ }).count(), 0);
  const api = await session(origin, launch);
  const [cv] = (await api("/me/resumes")).filter((x) => x.position === "Сервис-менеджер");
  await api(`/me/resumes/${cv.id}/actions/publish?version=${cv.revision}`, "POST");
  await employer.goto(origin + "/hire/specialists");
  await heading(employer, "Сервис-менеджер").click();
  const choices = employer.waitForResponse(
    (response) =>
      response.url().includes("/interactions/options?resume_id=") &&
      !response.url().includes("availability_only"),
  );
  await link(employer, "Пригласить").click();
  const response = await choices;
  assert.equal(response.status(), 200, await response.text());
  const available = await response.json();
  assert.ok(available.offers.some((o) => o.data.title === "Дизайнер прототипа"));
  const teamSelect = employer.getByRole("combobox", { name: "Команда", exact: true });
  assert.equal(await teamSelect.inputValue(), available.active_team);
  await employer
    .getByLabel("Предложение", { exact: true })
    .selectOption({ label: "Дизайнер прототипа" });
  await employer.getByLabel("Сообщение (по желанию)").fill("Приглашаем обсудить прототип.");
  await shot(employer, "04-invitation");
  await button(employer, "Отправить приглашение").click();
  await employer.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  const invitation = employer.url().split("/").pop();
  await candidate.goto(origin + "/work/profile");
  await link(candidate, "Отклики и приглашения").click();
  await button(candidate, "Приглашения").click();
  await link(candidate, "Дизайнер прототипа").waitFor();
  await shot(candidate, "05-candidate-inbox");
  await link(candidate, "Открыть взаимодействие").click();
  await candidate.getByText("Условия на момент отправки", { exact: true }).click();
  await heading(candidate, "Результат проекта").waitFor();
  const terms = candidate.locator("details[open] .record-preview .record-fields strong");
  assert.ok((await terms.innerText()).trim().length > 0);
  assert.equal(await button(candidate, "Принять приглашение").isEnabled(), false);
  await candidate.getByRole("checkbox", { name: /Передать эту версию/ }).check();
  await button(candidate, "Принять приглашение").click();
  await heading(candidate, "Обмен контактами").waitFor();
  await employer.reload();
  await heading(employer, "Обмен контактами").waitFor();
  assert.equal(await employer.getByRole("link", { name: /Открыть Telegram/ }).count(), 0);
  await writeFile(records, JSON.stringify({ application, invitation }));
  console.log(
    "M7 A: draft application, employer review, mutual interest, voluntary contacts and bilateral completion passed",
  );
  console.log(
    "M7 B: published resume, invitation to a specific project, reviewed terms, explicit resume consent and discussion passed",
  );
}
export async function verifyHistory(origin, candidate, employer) {
  const { application, invitation } = JSON.parse(await readFile(records, "utf8"));
  for (const launch of [candidate, employer]) {
    const api = await session(origin, launch);
    const completed = await api("/interactions/" + application);
    assert.equal(completed.status, "completed");
    assert.ok(completed.history.filter((x) => x.kind === "complete").length === 2);
    assert.equal(completed.contacts.length, 0);
    const ongoing = await api("/interactions/" + invitation);
    assert.equal(ongoing.status, "discussion");
    assert.equal(ongoing.original.data.title, "Дизайнер прототипа");
    assert.equal(ongoing.resume.data.position, "Сервис-менеджер");
  }
  console.log(
    "M7 persistence: both participants reopened both records, snapshots and history after PostgreSQL and API restart",
  );
}
