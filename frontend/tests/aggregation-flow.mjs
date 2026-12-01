import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { session } from "./favorites-flow.mjs";

export async function exerciseAggregation(browser, viewer, origin, ca, adminData, modData) {
  const fixture = await readFile("../backend/tests/compose_vacancy_fixture.py");
  function feed(action, code = "fixture-a") {
    return execFileSync(
      "docker",
      [
        "compose",
        "-f",
        "../docker-compose.yml",
        "exec",
        "-T",
        "backend",
        "python",
        "-",
        action,
        code,
      ],
      { input: fixture, encoding: "utf8" },
    ).trim();
  }
  const a = await session(origin, ca),
    adm = await session(origin, adminData),
    mod = await session(origin, modData);
  const base = "/trust/staff/vacancy-sources/";
  const read = async (q) => a("/discovery/offers?q=" + encodeURIComponent(q));
  const shots = "test-results/m11";
  await mkdir(shots, { recursive: true });
  for (const code of ["fixture-a", "fixture-b"]) {
    feed("register", code);
    feed("initial", code);
  }
  const context = await browser.newContext({ viewport: { width: 980, height: 900 } });
  await context.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body:
        "window.Telegram={WebApp:{initData:" +
        JSON.stringify(adminData) +
        ",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}",
    }),
  );
  const staff = await context.newPage();
  await staff.goto(origin + "/trust/staff/sources");
  await staff.getByRole("button", { name: "Продолжить", exact: true }).click();
  const card = staff
    .locator("article")
    .filter({ has: staff.getByRole("heading", { name: "Стенд A", exact: true }) });
  const command = async (name) => {
    const wait = staff.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(base + "fixture-a"),
    );
    await card.getByRole("button", { name, exact: true }).click();
    assert.ok((await wait).ok());
  };
  await command("Активировать");
  await command("Запустить синхронизацию");
  assert.equal(JSON.parse(feed("run")).ok, true);
  await staff.reload();
  await card.getByText("Актуальных вакансий · 2").waitFor();
  await card.getByRole("button", { name: "История запусков" }).click();
  await staff.screenshot({ path: shots + "/02-source-registry.png" });
  const title = "Аналитик интеграций M11",
    first = (await read(title)).items[0],
    second = (await read("Инженер вакансий M11")).items[0];
  assert.ok(first && second);
  await viewer.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("vnyatno:discovery:")) localStorage.removeItem(k);
  });
  await viewer.goto(origin + "/work/feed");
  await viewer.getByRole("button", { name: "Работа", exact: true }).click();
  const search = viewer.getByRole("searchbox").first();
  await search.fill("Аналитик");
  await viewer.getByRole("heading", { name: "Аналитик смены", exact: true }).waitFor();
  await viewer.getByRole("heading", { name: title, exact: true }).waitFor();
  await viewer.screenshot({ path: shots + "/01-feed.png", fullPage: true });
  await search.fill(title);
  await viewer.getByRole("heading", { name: title, exact: true }).click();
  await viewer.waitForURL("**/external/" + first.id);
  const outbound = viewer.getByRole("link", { name: "К вакансии", exact: true });
  await outbound.waitFor();
  assert.equal(await viewer.getByRole("link", { name: "Откликнуться" }).count(), 0);
  await viewer.screenshot({ path: shots + "/03-external.png" });
  await viewer.context().route("https://jobs.example.org/**", (r) => {
    assert.equal(r.request().headers().referer, undefined);
    return r.fulfill({ body: "Контролируемый оригинал", contentType: "text/plain;charset=utf-8" });
  });
  const next = viewer.waitForEvent("popup");
  await outbound.click();
  const popup = await next;
  await popup.waitForURL("https://jobs.example.org/v/analysis");
  await popup.close();
  console.log(
    "M11 A: authorized source activation, independent worker, database, feed, details and explicit outbound link passed",
  );
  for (const id of [first.id, second.id]) await a("/me/favorites/work/external/" + id, "PUT");
  feed("update");
  assert.equal(JSON.parse(feed("run")).ok, true);
  const hit = (await read(title)).items;
  assert.equal(hit.length, 1);
  assert.equal(hit[0].id, first.id);
  assert.equal(hit[0].salary.minimum, "180000");
  assert.equal(
    (await a("/me/favorites/work")).items.find((x) => x.item?.id === first.id).item.salary.minimum,
    "180000",
  );
  const before = (await a("/me/favorites/work")).items;
  const ids = [first, second].map((v) => before.find((x) => x.item?.id === v.id).id);
  feed("close");
  assert.equal(JSON.parse(feed("run")).ok, true);
  assert.equal((await read(title)).total, 0);
  assert.equal((await a("/me/favorites/work")).items.find((x) => x.id === ids[0]).item, null);
  console.log(
    "M11 B: stable identity, updated salary in feed and favorites, explicit closure passed",
  );
  await viewer.goto(origin + "/external/" + second.id);
  await viewer.getByText("Дополнительные действия", { exact: true }).click();
  await viewer.getByText("Пожаловаться", { exact: true }).click();
  const wait = viewer.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/reports"),
  );
  await viewer.getByRole("button", { name: "Отправить жалобу" }).click();
  const response = await wait;
  assert.equal(response.status(), 201);
  const report = await response.json();
  const path = "/trust/staff/requests/" + report.id;
  await mod(path + "/decision", "POST", {
    action: "confirmed",
    version: 1,
    reason: "Материал проверен.",
  });
  await mod(
    path + "/measures",
    "POST",
    { kind: "hide", version: 2, reason: "Объявление скрыто площадкой." },
    201,
  );
  assert.equal(JSON.parse(feed("run")).ok, true);
  assert.equal((await read("Инженер вакансий M11")).total, 0);
  await a("/external-vacancies/" + second.id, "GET", undefined, 404);
  assert.equal((await a("/me/favorites/work")).items.find((x) => x.id === ids[1]).item, null);
  console.log(
    "M11 C: member report, moderator decision, hidden direct link and bookmark after reimport passed",
  );
  feed("offline");
  assert.equal(JSON.parse(feed("run")).ok, false);
  assert.equal((await adm(base + "fixture-a/runs"))[0].state, "failed");
  await adm(base + "fixture-b", "POST", { action: "activate" });
  assert.equal(JSON.parse(feed("run", "fixture-b")).ok, true);
  assert.equal((await read("Координатор M11")).total, 1);
  feed("retry-due");
  feed("close");
  assert.equal(JSON.parse(feed("run")).ok, true);
  assert.equal((await adm(base + "fixture-a/runs"))[0].state, "ok");
  for (const vid of [first.id, second.id]) await a("/me/favorites/work/external/" + vid, "DELETE");
  console.log("M11 D: recorded outage, independent source and API availability, recovery passed");
  await context.close();
}
