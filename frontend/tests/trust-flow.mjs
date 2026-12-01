import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { offer, session } from "./favorites-flow.mjs";

const folder = "test-results/m10";
const records = "test-results/m10-records.json";
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: folder + "/" + name + ".png", animations: "disabled" });
}
async function submitted(page, action, part) {
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(part),
  );
  await btn(page, action).click();
  const res = await response;
  assert.ok(res.ok(), await res.text());
  return res.json();
}
async function decide(page, origin, row, action, reason, scope) {
  await page.goto(origin + "/trust/staff/" + row.id);
  await field(page, "Решение").selectOption(action);
  if (scope) await field(page, "Объём подтверждения").selectOption(scope);
  await field(page, "Основание решения").fill(reason);
  return submitted(page, "Зафиксировать решение", "/decision");
}
async function application(page, origin, job, cv) {
  await page.goto(origin + "/offers/" + job.id + "/apply");
  await field(page, "Резюме для отправки").selectOption(cv);
  await btn(page, "Подтвердить отправку отклика").click();
  await page.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  return page.url().split("/").pop();
}
async function report(page, origin, iid, category, note) {
  await page.goto(origin + "/interactions/" + iid);
  await page.getByText("Дополнительные действия", { exact: true }).click();
  await page.getByText("Пожаловаться", { exact: true }).click();
  await field(page, "Причина жалобы").selectOption(category);
  await field(page, "Описание (по желанию)").fill(note);
  return submitted(page, "Отправить жалобу", "/reports");
}
export async function exerciseTrust(browser, candidate, employer, origin, ca, em, mod, bootstrap) {
  await mkdir(folder, { recursive: true });
  const a = await session(origin, ca),
    b = await session(origin, em),
    c = await session(origin, mod);
  const admin = await session(origin, bootstrap);
  const login = await fetch(origin + "/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ init_data: mod }),
  });
  const account = (await login.json()).account_id;
  execFileSync(
    "docker",
    [
      "compose",
      "-f",
      "../docker-compose.yml",
      "exec",
      "-T",
      "backend",
      "python",
      "-m",
      "app.trust.admin",
      "bootstrap",
      "8825",
    ],
    { stdio: "pipe" },
  );
  await admin("/trust/staff/roles/" + account, "PUT", { role: "moderator" });
  const ctx = await browser.newContext({ viewport: { width: 980, height: 900 } });
  await ctx.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body:
        "window.Telegram={WebApp:{initData:" +
        JSON.stringify(mod) +
        ',platform:"android",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}',
    }),
  );
  const staff = await ctx.newPage();
  await staff.goto(origin + "/trust/staff");
  await btn(staff, "Продолжить").click();
  await staff.getByRole("heading", { name: "Пространство модерации" }).waitFor();
  await field(staff, "Статус обращения").waitFor();
  console.log("M10 moderator entered the protected queue.");
  const m9 = JSON.parse(await readFile("test-results/m9-records.json", "utf8")),
    m8 = JSON.parse(await readFile("test-results/m8-records.json", "utf8"));
  const team = (await b("/offers/" + m9.project)).team_id,
    root = "/me/teams/" + team + "/offers",
    seed = await b(root + "/" + m9.job);
  const first = await offer(b, root, seed, "Инженер клиентского сервиса"),
    second = await offer(b, root, seed, "Аналитик смены");
  const iid = await application(candidate, origin, first, m8.cv);
  await a("/me/favorites/work/offer/" + first.id, "PUT");
  const savedOffer = (await a("/me/favorites/work")).items.find((x) => x.item?.id === first.id);
  assert.ok(savedOffer);
  const edited = await b(root + "/" + first.id + "?version=" + first.revision, "PUT", {
    ...first.data,
    brief: "После отклика добавлено обязательное дежурство.",
  });
  const initial = await report(
    candidate,
    origin,
    iid,
    "selection",
    "После отклика изменились согласованные условия дежурства.",
  );
  await link(candidate, "Статус обращения").click();
  await candidate.getByRole("heading", { name: "История рассмотрения" }).waitFor();
  await shot(candidate, "01-reporter");
  await staff.goto(origin + "/trust/staff");
  await link(staff, "Жалоба · Изменились условия отбора").waitFor();
  await shot(staff, "02-queue");
  await staff.goto(origin + "/trust/staff/" + initial.id);
  await staff.getByText("Первоначальные условия", { exact: true }).click();
  const dossier = await c("/trust/staff/requests/" + initial.id);
  assert.notEqual(dossier.evidence.original.brief, dossier.evidence.current.brief);
  await shot(staff, "03-evidence");
  await decide(
    staff,
    origin,
    initial,
    "confirmed",
    "Первоначальные условия изменены после отклика.",
  );
  await field(staff, "Мера").selectOption("hide");
  await field(staff, "Основание решения").fill("Вакансия скрыта до пересмотра условий дежурства.");
  const limit = await submitted(staff, "Применить меру", "/measures");
  assert.equal((await a("/discovery/offers?q=" + encodeURIComponent(first.data.title))).total, 0);
  assert.equal(
    (await a("/me/favorites/work")).items.find((x) => x.id === savedOffer.id)?.item,
    null,
  );
  await a("/offers/" + first.id, "GET", undefined, 404);
  await a("/interactions/options?offer_id=" + first.id, "GET", undefined, 404);
  assert.equal((await a("/interactions/" + iid)).original.data.brief, first.data.brief);
  await employer.goto(origin + "/trust");
  await btn(employer, "Обжаловать").click();
  await field(employer, "Основание пересмотра").fill("Условия уточнены. Просим проверить решение.");
  const appeal = await submitted(employer, "Отправить обжалование", "/appeal");
  await shot(employer, "04-appeal");
  await b(root + "/" + first.id + "/actions/pause?version=" + edited.revision, "POST");
  await decide(staff, origin, appeal, "overturned", "Ограничение снято после пересмотра.");
  await a("/offers/" + first.id, "GET", undefined, 404);
  await a("/me/favorites/work/offer/" + first.id, "DELETE");
  console.log(
    "M10 A: report with original/current M7 terms, decision, hidden search/detail/favorite, appeal and independent publication state passed.",
  );
  const iid2 = await application(candidate, origin, second, m8.cv);
  const before = await b("/interactions/" + iid2);
  await b("/interactions/" + iid2 + "/actions", "POST", {
    action: "decline",
    version: before.version,
    note: "Выбран другой кандидат.",
  });
  const falseReport = await report(
    candidate,
    origin,
    iid2,
    "other",
    "Не согласен с отказом в кандидатуре.",
  );
  await decide(
    staff,
    origin,
    falseReport,
    "rejected",
    "Выбор другого кандидата не нарушает правил.",
  );
  assert.equal((await b("/trust/me")).limits.length, 0);
  console.log(
    "M10 B: moderator rejected complaint following a normal refusal, no sanction created.",
  );
  await employer.goto(origin + "/hire/team");
  await employer.getByText("Подтвердить сведения", { exact: true }).click();
  await field(employer, "Подтверждающие сведения").fill(
    "Публичная страница проекта example.org и корпоративный контакт команды.",
  );
  const verification = await submitted(employer, "Отправить заявку", "/verification");
  await decide(
    staff,
    origin,
    verification,
    "verified",
    "Проверена связь представителя с проектом.",
    "representative",
  );
  await candidate.goto(origin + "/teams/" + team);
  await candidate
    .getByText("Связь представителя с командой подтверждена", { exact: true })
    .waitFor();
  await shot(candidate, "05-verified-team");
  await decide(
    staff,
    origin,
    verification,
    "revoked",
    "Ранее подтверждённая связь с проектом прекратилась.",
  );
  await candidate.reload();
  await candidate.getByText("Сведения пока не подтверждены", { exact: true }).waitFor();
  console.log("M10 C: manual team verification, public scope, reasoned revocation passed.");
  await a("/trust/staff/audit", "GET", undefined, 403);
  await a("/trust/staff/roles/" + account, "PUT", { role: "admin" }, 403);
  await b("/trust/requests/" + initial.id, "GET", undefined, 404);
  const casePath = "/me/portfolio/cases/" + m8.visual,
    visual = await a(casePath);
  const published = await a(
    casePath + "/actions/publish?confirm=true&version=" + visual.revision,
    "POST",
  );
  const media = "/portfolio/cases/" + m8.visual + "/media/" + m8.asset;
  await b(media);
  await b("/me/favorites/hire/portfolio_case/" + m8.visual, "PUT");
  const savedCase = (await b("/me/favorites/hire")).items.find((x) => x.item?.id === m8.visual);
  assert.ok(savedCase);
  const photoReport = await b(
    "/trust/reports",
    "POST",
    { kind: "portfolio_case", target: m8.visual, category: "rights" },
    201,
  );
  const confirmed = await c("/trust/staff/requests/" + photoReport.id + "/decision", "POST", {
    version: photoReport.revision,
    action: "confirmed",
    reason: "Подтверждено отсутствие разрешения на публикацию.",
  });
  await c(
    "/trust/staff/requests/" + photoReport.id + "/measures",
    "POST",
    {
      kind: "hide",
      version: confirmed.revision,
      reason: "Публикация ограничена до подтверждения прав.",
    },
    201,
  );
  await b("/portfolio/cases/" + m8.visual, "GET", undefined, 404);
  await b(media, "GET", undefined, 404);
  await b(media + "?thumb=true", "GET", undefined, 404);
  await employer.goto(origin + "/portfolio/" + m8.visual);
  await employer.getByRole("alert").waitFor();
  assert.equal((await b("/discovery/cases?q=" + encodeURIComponent(visual.data.title))).total, 0);
  assert.equal(
    (await b("/me/favorites/hire")).items.find((x) => x.id === savedCase.id)?.item,
    null,
  );
  await b("/me/favorites/hire/portfolio_case/" + m8.visual, "DELETE");
  await a(casePath + "/actions/unpublish?version=" + published.revision, "POST");
  await staff.goto(origin + "/trust/staff");
  await btn(staff, "Журнал решений").click();
  await link(staff, "Основание решения").first().waitFor();
  await shot(staff, "06-audit");
  await writeFile(
    records,
    JSON.stringify({
      first: first.id,
      team,
      initial: initial.id,
      appeal: appeal.id,
      falseReport: falseReport.id,
      verification: verification.id,
      limit: limit.id,
      visual: m8.visual,
      media,
      iid,
    }),
  );
  await ctx.close();
  console.log(
    "M10 D: member and moderator boundaries, confidential complaint, hidden case, full photo and thumbnail checked with independent signed accounts.",
  );
}
export async function verifyTrust(origin, ca, em, mod) {
  const a = await session(origin, ca),
    b = await session(origin, em),
    c = await session(origin, mod),
    r = JSON.parse(await readFile(records, "utf8"));
  assert.equal((await c("/trust/staff/requests/" + r.initial)).status, "confirmed");
  assert.equal((await b("/trust/requests/" + r.appeal)).status, "overturned");
  assert.equal((await a("/trust/requests/" + r.falseReport)).status, "rejected");
  assert.equal((await b("/trust/teams/" + r.team)).verification.status, "revoked");
  await b(r.media, "GET", undefined, 404);
  assert.ok((await a("/interactions/" + r.iid)).history.length);
  console.log(
    "M10 restart: roles, decisions, appeal, visibility and historical interaction persisted.",
  );
}
