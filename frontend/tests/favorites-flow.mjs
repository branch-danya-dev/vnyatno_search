import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const records = "test-results/m9-records.json";
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const jobTitle = "Координатор поддержки",
  projectTitle = "Проект сервисной аналитики",
  position = "Аналитик качества сервиса",
  teamCase = "Запуск линии поддержки";
export async function session(origin, launch) {
  const login = await fetch(origin + "/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ init_data: launch }),
  });
  assert.equal(login.status, 200);
  const token = (await login.json()).access_token;
  return async (path, method = "GET", body, status = 200) => {
    const blob = Buffer.isBuffer(body),
      raw = await fetch(origin + "/api/v1" + path, {
        method,
        headers: {
          Authorization: "Bearer " + token,
          ...(body ? { "Content-Type": blob ? "image/png" : "application/json" } : {}),
        },
        body: blob ? body : JSON.stringify(body),
      });
    assert.equal(
      raw.status,
      status,
      method + " " + path + " " + (raw.ok ? "" : await raw.clone().text()),
    );
    return raw.ok && raw.headers.get("content-type")?.includes("application/json")
      ? raw.json()
      : null;
  };
}
export async function offer(api, root, orig, title) {
  const draft = await api(
    root + "/" + orig.id + "/actions/duplicate?version=" + orig.revision,
    "POST",
  );
  const path = root + "/" + draft.id;
  const saved = await api(path + "?version=" + draft.revision, "PUT", { ...draft.data, title });
  return api(path + "/actions/publish?version=" + saved.revision, "POST");
}
async function screenshot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "test-results/m9/" + name + ".png", animations: "disabled" });
}
async function mark(page, title) {
  const card = page.locator(".record-card").filter({ has: heading(page, title) });
  await btn(card, "Сохранить в избранное").click();
  await btn(card, "Убрать из избранного").waitFor();
  await page.waitForFunction(
    () => !document.querySelector('.favorite-mark[aria-pressed="true"]:disabled'),
  );
}
export async function exerciseFavorites(candidate, employer, origin, ca, em) {
  await mkdir("test-results/m9", { recursive: true });
  const a = await session(origin, ca),
    b = await session(origin, em);
  const { analytic, cv } = JSON.parse(await readFile("test-results/m8-records.json", "utf8"));
  const source = (await b("/discovery/offers")).items.find((r) => r.kind === "job");
  const team = (await b("/offers/" + source.id)).team_id,
    own = "/me/teams/" + team + "/offers";
  const originals = await b(own);
  const job = await offer(
    b,
    own,
    originals.find((o) => o.data.kind === "job" && o.status === "published"),
    jobTitle,
  );
  const project = await offer(
    b,
    own,
    originals.find((o) => o.data.kind === "project" && o.status === "published"),
    projectTitle,
  );
  const m8 = await a("/portfolio/cases/" + analytic),
    draft = await b("/me/portfolio/cases", "POST", undefined, 201),
    casePath = "/me/portfolio/cases/" + draft.id;
  const cs = await b(casePath + "?version=" + draft.revision, "PUT", {
    ...m8.data,
    title: teamCase,
    author: "Команда поддержки",
  });
  await b(casePath + "/actions/publish?confirm=true&version=" + cs.revision, "POST");
  const originalCv = await a("/me/resumes/" + cv),
    copy = await a(
      "/me/resumes/" + cv + "/actions/duplicate?version=" + originalCv.revision,
      "POST",
    ),
    cvPath = "/me/resumes/" + copy.id;
  let resume = await a(cvPath + "?version=" + copy.revision, "PUT", { ...copy.data, position });
  resume = await a(
    cvPath + "/photo?version=" + resume.revision,
    "PUT",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
      "base64",
    ),
  );
  resume = await a(cvPath + "/actions/publish?version=" + resume.revision, "POST");
  const binding = await a(cvPath + "/portfolio");
  await a(cvPath + "/portfolio", "PUT", { ids: [analytic], version: binding.version });
  console.log(
    "M9 fixtures published through M3, M5 and M8 with an attached case and protected photo.",
  );
  // Start the independent M9 journeys from the default catalog filters.
  for (const page of [candidate, employer])
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.startsWith("vnyatno:discovery:")) localStorage.removeItem(key);
    });
  await candidate.goto(origin + "/work/feed");
  await btn(candidate, "Работа").click();
  await mark(candidate, jobTitle);
  await btn(candidate, "Проекты").click();
  await mark(candidate, projectTitle);
  await candidate.goto(origin + "/work/portfolio?tab=all");
  await mark(candidate, teamCase);
  await candidate.goto(origin + "/work/my");
  await candidate.getByText("Найдено: 3", { exact: true }).waitFor();
  await screenshot(candidate, "01-work");
  for (const [filter, name] of [
    ["Проекты", projectTitle],
    ["Кейсы", teamCase],
    ["Вакансии", jobTitle],
  ]) {
    await btn(candidate, filter).click();
    await heading(candidate, name).waitFor();
    assert.equal(await candidate.locator(".favorites .record-card").count(), 1);
  }
  await heading(candidate, jobTitle).click();
  await btn(candidate, "Убрать из избранного").waitFor();
  await link(candidate, "Откликнуться").click();
  await candidate.getByLabel("Резюме для отправки").selectOption(cv);
  await btn(candidate, "Подтвердить отправку отклика").click();
  await candidate.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  const application = candidate.url().split("/").pop();
  assert.equal((await a("/interactions/" + application)).direction, "application");
  await b(own + "/" + job.id + "/actions/pause?version=" + job.revision, "POST");
  await candidate.goto(origin + "/work/my");
  await candidate.getByText("Материал больше недоступен.").waitFor();
  assert.equal(await heading(candidate, jobTitle).count(), 0);
  await screenshot(candidate, "03-work-unavailable");
  console.log("M9 A passed: saved job, project and case, M7 application and paused job.");
  await employer.goto(origin + "/hire/specialists");
  await btn(employer, "Резюме").click();
  await mark(employer, position);
  await btn(employer, "Кейсы").click();
  await employer.getByLabel("Поиск по кейсам").fill("Сроки решения заявок");
  await mark(employer, m8.data.title);
  await employer.goto(origin + "/hire/my");
  await employer.getByText("Найдено: 2", { exact: true }).waitFor();
  await screenshot(employer, "02-hire");
  await link(employer, m8.data.title).click();
  await employer.waitForURL(origin + "/portfolio/" + analytic);
  await link(employer, position).waitFor();
  await employer.goto(origin + "/hire/my");
  await heading(employer, position).click();
  await employer.waitForURL(origin + "/resumes/" + resume.id);
  await btn(employer.locator("main.team-public"), "Убрать из избранного").waitFor();
  await employer.getByRole("img", { name: "Фотография для резюме" }).waitFor();
  await btn(employer, "Портфолио").click();
  await link(employer, m8.data.title).waitFor();
  await link(employer, "Пригласить").click();
  await employer.getByLabel("Предложение", { exact: true }).selectOption(project.id);
  await btn(employer, "Отправить приглашение").click();
  await employer.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  const invitation = employer.url().split("/").pop();
  assert.equal((await b("/interactions/" + invitation)).direction, "invitation");
  await b("/resumes/" + resume.id + "/photo");
  await a(cvPath + "/actions/unpublish?version=" + resume.revision, "POST");
  await employer.goto(origin + "/hire/my");
  await employer.getByText("Материал больше недоступен.").waitFor();
  assert.equal(await heading(employer, position).count(), 0);
  assert.equal(await employer.locator(".favorites img").count(), 0);
  await screenshot(employer, "04-hire-unavailable");
  const r = { job: job.id, project: project.id, resume: resume.id, application, invitation };
  await writeFile(records, JSON.stringify(r));
  await verifyFavorites(origin, ca, em);
  console.log(
    "M9 A and B passed on production frontend, backend and PostgreSQL: catalog saves, saved detail, M7 application and invitation, withdrawal and protected photo.",
  );
}
export async function verifyFavorites(origin, ca, em) {
  const a = await session(origin, ca),
    b = await session(origin, em),
    r = JSON.parse(await readFile(records, "utf8"));
  const work = await a("/me/favorites/work"),
    hire = await b("/me/favorites/hire");
  assert.equal(work.total, 3);
  assert.equal(hire.total, 2);
  for (const rows of [work, hire])
    assert.equal(rows.items.filter((x) => x.item === null).length, 1);
  assert.ok(work.items.some((x) => x.item?.id === r.project));
  for (const path of ["", "/portfolio", "/photo"])
    await b("/resumes/" + r.resume + path, "GET", undefined, 404);
  await a("/offers/" + r.job, "GET", undefined, 404);
  assert.equal((await a("/me/favorites/hire")).total, 0);
  assert.equal((await b("/me/favorites/work")).total, 0);
  const historic = await b("/interactions/" + r.invitation);
  assert.equal(historic.public_resume, false);
  assert.equal(historic.resume, null);
  assert.equal((await a("/interactions/" + r.application)).offer_id, r.job);
  console.log(
    "M9 persistence: fresh account sessions, independent lists, hidden source/media and M7 access verified.",
  );
}
