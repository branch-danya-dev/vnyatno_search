import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function exerciseDiscovery(page, ownerPage, origin, signed, directory) {
  // Republish the real records created through the M3–M5 editors in this disposable stack.
  const login = await fetch(origin + "/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ init_data: signed }),
  });
  assert.equal(login.status, 200);
  const { access_token } = await login.json();
  async function api(url, method = "GET") {
    const response = await fetch(origin + "/api/v1" + url, {
      method,
      headers: { Authorization: `Bearer ${access_token}` },
    });
    assert.equal(response.status, 200, url);
    return response.json();
  }
  const teams = await api("/me/teams"),
    team = teams.teams.find((t) => t.id === teams.active_id);
  const teamPath = "/me/teams/" + team.id;
  const act = (url, action, row) =>
    api(`${url}/${row.id}/actions/${action}?version=${row.revision}`, "POST");
  await act("/me/teams", "publish", team);
  for (const row of await api(teamPath + "/offers"))
    if (row.status === "paused") await act(teamPath + "/offers", "resume", row);
  const resume = (await api("/me/resumes")).find((r) => r.position === "Сервис-менеджер");
  const live = await act("/me/resumes", "publish", resume);
  await mkdir(directory, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(directory, name + ".png"), animations: "disabled" });
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const title = (name) => page.getByRole("heading", { name, exact: true });
  const search = page.getByRole("searchbox");
  await page.goto(origin + "/work/feed");
  await title("Сервис-менеджер").waitFor();
  await title("Дизайнер прототипа").waitFor();
  await shot("01-offers");
  await button("Проекты").click();
  await title("Дизайнер прототипа").waitFor();
  await page.getByText("Найдено: 1", { exact: true }).waitFor();
  await title("Дизайнер прототипа").click();
  await page.getByRole("link", { name: "Страница команды" }).waitFor();
  await shot("02-project");
  await page.getByRole("link", { name: "Страница команды" }).click();
  await title("Пульс").waitFor();
  await page.goBack();
  await button("← Назад").click();
  assert.equal(await button("Проекты").getAttribute("aria-pressed"), "true");
  await button("Работа").click();
  await search.fill("инцид");
  await button("Расширенные фильтры").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Отбор и сроки", { exact: true }).click();
  await dialog.getByLabel("Тестовое задание", { exact: true }).selectOption("paid");
  await dialog.getByRole("button", { name: "Применить" }).click();
  await title("Сервис-менеджер").click();
  await page.getByRole("link", { name: "Страница команды" }).waitFor();
  await shot("03-job");
  await button("← Назад").click();
  assert.equal(await search.inputValue(), "инцид");
  await button("Ищу специалистов").click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Специалисты", exact: true })
    .click();
  await title("Сервис-менеджер").waitFor();
  assert.equal(await search.inputValue(), "");
  await button("Кейсы").waitFor();
  await button("Резюме").click();
  await search.fill("SQL");
  await page.getByText("Найдено: 1", { exact: true }).waitFor();
  await shot("04-specialists");
  await title("Сервис-менеджер").click();
  await title("Образование").waitFor();
  assert.equal(await page.getByRole("link", { name: "Редактировать" }).count(), 0);
  await shot("05-resume");
  await ownerPage.goto(origin + "/work/feed");
  const resumeSource = ownerPage.getByRole("combobox", { name: "Подборка по резюме" });
  await resumeSource.selectOption(live.id);
  await ownerPage.getByText("Найдено: 2", { exact: true }).waitFor();
  await ownerPage.goto(origin + "/hire/specialists");
  const offerSource = ownerPage.getByRole("combobox", { name: "Подборка по предложению" });
  await offerSource.selectOption({ label: "Сервис-менеджер" });
  await ownerPage.getByText("Найдено: 1", { exact: true }).waitFor();
  await ownerPage.reload();
  await offerSource.waitFor();
  assert.equal(await offerSource.locator("option:checked").textContent(), "Сервис-менеджер");
  await act("/me/resumes", "unpublish", live);
  await page.reload();
  await page.getByRole("alert").filter({ hasText: "Резюме недоступно" }).waitFor();
  await button("← Назад").click();
  await page.getByText("По этим условиям ничего не найдено.").waitFor();
  await button("Ищу работу").click();
  await title("Сервис-менеджер").waitFor();
  assert.equal(await search.inputValue(), "инцид");
  assert.equal(await button("Работа").getAttribute("aria-pressed"), "true");
  console.log(
    "M6: live offer, project, team, resume, filter persistence, independent catalogs and withdrawal passed",
  );
}
