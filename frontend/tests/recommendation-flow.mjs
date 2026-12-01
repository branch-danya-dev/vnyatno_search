import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { offer, session } from "./favorites-flow.mjs";

export async function exerciseRecommendations(candidate, employer, origin, ca, em) {
  const a = await session(origin, ca),
    b = await session(origin, em);
  const shots = "test-results/m12",
    fixture = await readFile("../backend/tests/compose_m12_worker.py");
  await mkdir(shots, { recursive: true });
  const dc = (args, options = {}) =>
    execFileSync("docker", ["compose", "-f", "../docker-compose.yml", ...args], {
      encoding: "utf8",
      ...options,
    }).trim();
  dc(["stop", "recommendation-worker"]);
  const stage = (action) =>
    dc(["run", "--rm", "--no-deps", "-T", "recommendation-worker", "python", "-", action], {
      input: fixture,
    });
  const snap = async (p, name) =>
    p.screenshot({ path: shots + "/" + name + ".png", fullPage: true });
  const m9 = JSON.parse(await readFile("test-results/m9-records.json", "utf8")),
    m8 = JSON.parse(await readFile("test-results/m8-records.json", "utf8"));
  const team = (await b("/offers/" + m9.project)).team_id,
    own = "/me/teams/" + team + "/offers";
  const seed = (await b(own)).find((x) => x.data.kind === "job" && x.status === "published");
  const newJob = (t) => offer(b, own, seed, t);
  const timestamp = Math.floor(Date.now() / 1000),
    owner = 8823;
  const sig = createHmac("sha256", process.env.BOT_TOKEN)
    .update("private-start:" + owner + ":" + timestamp)
    .digest("hex");
  const verified = await fetch(origin + "/api/v1/bot/private-start", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Start-Signature": sig },
    body: JSON.stringify({ owner_id: owner, timestamp }),
  });
  assert.equal(verified.status, 200);
  await candidate.goto(origin + "/notification-settings");
  await candidate.getByLabel("Подборки работы").selectOption("immediate");
  await candidate.getByLabel("Доставка через Telegram").check();
  await candidate.getByRole("button", { name: "Сохранить настройки" }).click();
  await candidate.getByText("Настройки сохранены.").waitFor();
  await snap(candidate, "01-settings");
  await candidate.goto(origin + "/work/feed");
  await candidate.getByRole("button", { name: "Работа", exact: true }).click();
  await candidate.getByRole("searchbox").fill("Витрина");
  await candidate.getByRole("button", { name: "Расширенные фильтры" }).click();
  await candidate.getByRole("button", { name: "Сохранить фильтры", exact: true }).click();
  await candidate.getByLabel("Название поиска").fill("Витрина · работа");
  await candidate.getByLabel("Следить за новыми вакансиями").check();
  await candidate.getByLabel("Уведомлять о новых совпадениях").check();
  await snap(candidate, "02-search");
  await candidate.getByRole("button", { name: "Сохранить", exact: true }).click();
  await candidate.waitForURL("**/searches");
  await candidate.goto(origin + "/work/feed");
  await candidate.getByRole("searchbox").fill("");
  await candidate.getByRole("button", { name: "Проекты", exact: true }).click();
  await candidate.getByRole("button", { name: "Расширенные фильтры" }).click();
  await candidate.getByRole("button", { name: "Мои фильтры", exact: true }).click();
  await candidate.getByRole("button", { name: "Витрина · работа", exact: true }).click();
  assert.equal(await candidate.getByRole("searchbox").inputValue(), "Витрина");
  assert.equal(
    await candidate
      .getByRole("button", { name: "Работа", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  const job = await newJob("Витрина вакансий M12");
  stage("match");
  const n = (await a("/me/notifications")).find((n) => n.kind === "digest");
  assert.ok(n);
  const sent = JSON.parse(stage("success"));
  assert.ok(sent.some((url) => url.endsWith("/notifications/" + n.id)));
  await candidate.goto(origin + "/notifications/" + n.id);
  await candidate.getByRole("link", { name: "Витрина вакансий M12" }).waitFor();
  await snap(candidate, "03-digest");
  await candidate.getByRole("link", { name: "Витрина вакансий M12" }).click();
  await candidate.waitForURL("**/offers/" + job.id);
  stage("match");
  assert.equal((await a("/me/notifications")).filter((n) => n.kind === "digest").length, 1);
  console.log(
    "M12 A: saved search, publication, worker, controlled Telegram and deep link. No duplicate.",
  );

  const hire = await b(
    "/me/searches",
    "POST",
    {
      mode: "hire",
      name: "Специалисты для витрины",
      filters: { q: "Витринолог" },
      source: job.id,
      active: true,
      notify: true,
    },
    201,
  );
  await b("/me/notification-preferences", "PUT", { hire: "immediate" });
  const orig = await a("/me/resumes/" + m8.cv);
  const copy = await a(
    "/me/resumes/" + orig.id + "/actions/duplicate?version=" + orig.revision,
    "POST",
  );
  const cvPath = "/me/resumes/" + copy.id;
  let cv = await a(cvPath + "?version=" + copy.revision, "PUT", {
    ...copy.data,
    position: "Витринолог M12",
  });
  cv = await a(cvPath + "/actions/publish?version=" + cv.revision, "POST");
  const binding = await a(cvPath + "/portfolio");
  await a(cvPath + "/portfolio", "PUT", { ids: [m8.analytic], version: binding.version });
  stage("match");
  await employer.goto(origin + "/searches/" + hire.id + "/results");
  await employer.getByRole("heading", { name: "Витринолог M12" }).click();
  await employer.waitForURL("**/resumes/" + cv.id);
  assert.ok((await b("/resumes/" + cv.id + "/portfolio")).items.length > 0);
  await employer.goto(origin + "/resumes/" + cv.id + "/invite");
  await employer.getByLabel("Предложение", { exact: true }).selectOption(job.id);
  await employer.getByRole("button", { name: "Отправить приглашение", exact: true }).click();
  await employer.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  console.log("M12 B: new published resume, portfolio and manual M7 invitation.");

  const appJob = await newJob("Предложение для отклика M12");
  await candidate.goto(origin + "/offers/" + appJob.id + "/apply");
  await candidate.getByLabel("Резюме для отправки").selectOption(cv.id);
  await candidate.getByRole("button", { name: "Подтвердить отправку отклика" }).click();
  await candidate.waitForURL(/\/interactions\/[a-f0-9-]+$/);
  const iid = candidate.url().split("/").pop();
  const incoming = (await b("/me/notifications")).find((x) => x.kind === "application_sent");
  await employer.goto(origin + "/notifications/" + incoming.id);
  await employer.waitForURL("**/interactions/" + iid);
  await employer.getByRole("button", { name: "Подтвердить интерес", exact: true }).click();
  await employer.getByRole("heading", { name: "Обмен контактами" }).waitFor();
  const accepted = (await a("/me/notifications")).find((x) => x.kind === "application_accept");
  await candidate.goto(origin + "/notifications/" + accepted.id);
  await candidate.waitForURL("**/interactions/" + iid);
  console.log("M12 C: application, acceptance and authorized notification links on both sides.");
  stage("success");
  const expired = await newJob("Витрина закрытая M12");
  stage("match");
  const before = (await a("/me/notifications")).find((x) => x.kind === "digest");
  await b(own + "/" + expired.id + "/actions/close?version=" + expired.revision, "POST");
  const after = JSON.parse(stage("success"));
  assert.ok(!after.some((url) => url.endsWith("/notifications/" + before.id)));
  assert.equal((await a("/me/notifications/" + before.id)).items.length, 0);
  console.log("M12 D: closed vacancy removed immediately before delivery.");
  await newJob("Витрина повтор M12");
  stage("match");
  const throttle = JSON.parse(stage("throttle"));
  assert.ok(throttle.length);
  assert.ok(JSON.parse(stage("stats")).some((x) => x.state === "queued"));
  // Each stage runs in a newly created worker container using the same PostgreSQL queue.
  stage("advance");
  const again = JSON.parse(stage("success"));
  assert.deepEqual(again, throttle);
  console.log("M12 E: worker replacement, HTTP 429, retained queue and recovered delivery.");
  await candidate.goto(origin + "/notifications");
  await candidate.getByRole("link", { name: "Настройки доставки" }).waitFor();
  await snap(candidate, "04-inbox");
}
