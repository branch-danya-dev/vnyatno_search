import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

const origin = "http://127.0.0.1:8080",
  dir = resolve("test-results/m14"),
  headed = process.argv.includes("--open");
assert.equal(process.env.BOT_TOKEN, "ci-profile-fixture");
assert.ok(process.env.CI === "true" || process.env.COMPOSE_PROJECT_NAME === "vnyatno-m14-review");
await mkdir(dir, { recursive: true });
function compose(...args) {
  return execFileSync("docker", ["compose", ...args], { encoding: "utf8" }).trim();
}
const base = randomInt(1000000000, 1900000000);
async function user(uid, name) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: randomUUID(),
    user: JSON.stringify({ id: uid, first_name: name }),
  });
  const secret = createHmac("sha256", "WebAppData").update(process.env.BOT_TOKEN).digest();
  params.set(
    "hash",
    createHmac("sha256", secret)
      .update(
        [...params]
          .sort()
          .map(([k, v]) => k + "=" + v)
          .join("\n"),
      )
      .digest("hex"),
  );
  const launch = params.toString(),
    res = await fetch(origin + "/api/v1/auth/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ init_data: launch }),
    });
  assert.equal(res.status, 200);
  return { launch, token: (await res.json()).access_token };
}
const worker = await user(base, "Мария"),
  team = await user(base + 1, "Илья");
const offerIds = compose(
  "exec",
  "-T",
  "backend",
  "python",
  "-c",
  `
import os,sys,psycopg
from psycopg.types.json import Jsonb
from app.offer.models import Job
assert os.environ.get("BOT_TOKEN")=="ci-profile-fixture"
owner=int(sys.argv[1])
with psycopg.connect() as c:
    t=c.execute("INSERT INTO teams(owner_id,kind,status,data,published_at) VALUES(%s,'organization','published',%s,now()) RETURNING id",(owner,Jsonb({"name":"Контур сервиса","direction":"ИТ-сервисы"}))).fetchone()[0]
    c.execute("INSERT INTO account_team_selection(owner_id,team_id) VALUES(%s,%s)",(owner,t))
    data=Job(kind="job",title="Аналитик сервисных процессов",direction="Поддержка",brief="Развитие процессов поддержки",description="Исследование обращений и улучшение сервиса.",work_format="remote",salary={"minimum":"150000","maximum":"180000","currency":"RUB","unit":"месяц","tax":"net"}).model_dump(mode="json",exclude={"kind"})
    def add(fields):
        return c.execute("INSERT INTO offers(team_id,kind,status,data,published_at,expires_at) VALUES(%s,'job','published',%s,now(),now()+interval '30 days') RETURNING id",(t,Jsonb(fields))).fetchone()[0]
    print(add(data), add(data | {"title":"Специалист поддержки внутренних сервисов"}))
`,
  String(base + 1),
);
const [offer, secondOffer] = offerIds.split(/\s+/);
for (const id of [offer, secondOffer]) {
  const saved = await fetch(origin + "/api/v1/me/favorites/work/offer/" + id, {
    method: "PUT",
    headers: { Authorization: "Bearer " + worker.token },
  });
  assert.equal(saved.status, 200);
}
const browser = await chromium.launch({ headless: !headed }),
  errors = [];
async function open(person, theme) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: theme,
    deviceScaleFactor: 1,
    ...(!headed ? { recordVideo: { dir, size: { width: 390, height: 844 } } } : {}),
    storageState: {
      cookies: [],
      origins: [{ origin, localStorage: [{ name: "vnyatno.welcome.telegram.v1", value: "1" }] }],
    },
  });
  await ctx.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `const backs=new Set();window.Telegram={WebApp:{initData:${JSON.stringify(person.launch)},platform:"android",colorScheme:${JSON.stringify(theme)},ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return true},setBackgroundColor(){},setHeaderColor(){},setBottomBarColor(){},BackButton:{show(){},hide(){},onClick(f){backs.add(f)},offClick(f){backs.delete(f)}}}};window.addEventListener("review-back",()=>backs.forEach(f=>f()))`,
    }),
  );
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  return { p, ctx };
}
const btn = (p, name) => p.getByRole("button", { name, exact: true });
async function shot(p, n) {
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: resolve(dir, n + ".png"), animations: "disabled" });
}
try {
  const [w, t] = await Promise.all([open(worker, "light"), open(team, "dark")]);
  await Promise.all([
    w.p.goto(origin + "/offers/" + offer + "?mode=work"),
    t.p.goto(origin + "/hire/chats"),
  ]);
  await w.p.getByRole("link", { name: "Написать" }).click();
  const first = "Можно ли обсудить график перед откликом?";
  await w.p.getByLabel("Первое сообщение").fill(first);
  await btn(w.p, "Отправить запрос").click();
  await expect(w.p.getByText(first, { exact: true })).toBeVisible();
  await expect(w.p.getByRole("button", { name: "Отправить сообщение" })).toHaveCount(0);
  await t.p.getByRole("link").filter({ hasText: first }).click({ timeout: 20000 });
  await expect(t.p.getByText(first, { exact: true })).toBeVisible();
  if (headed) {
    await Promise.race([once(w.p, "close"), once(t.p, "close")]);
  } else {
    await shot(w.p, "light-request");
    await shot(t.p, "dark-request");
    await btn(t.p, "Начать общение").click();
    await t.p
      .getByLabel("Сообщение", { exact: true })
      .fill("Да, начало рабочего дня можно согласовать с командой.");
    await btn(t.p, "Отправить сообщение").click();
    await expect(
      w.p.getByText("Да, начало рабочего дня можно согласовать с командой.", { exact: true }),
    ).toBeVisible({ timeout: 15000 });
    const composer = w.p.getByLabel("Сообщение", { exact: true });
    const send = btn(w.p, "Отправить сообщение");
    const sent = "Спасибо. Предлагаю короткую встречу.";
    const next = "Удобно ли завтра после обеда?";
    const messages = "**/rooms/*/messages";
    await w.p.route(messages, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      await composer.fill(next);
      await route.fulfill({ response });
    });
    await composer.fill(sent);
    await send.click();
    await expect(send).toBeEnabled();
    await expect(composer).toHaveValue(next);
    await w.p.unroute(messages);
    await send.click();
    await expect(composer).toBeEmpty();
    for (const text of [sent, next]) {
      await expect(t.p.getByText(text, { exact: true })).toHaveCount(1, { timeout: 15000 });
    }
    await btn(w.p, "Предложить договорённость").click();
    await w.p.getByLabel("Название", { exact: true }).fill("Встреча с командой");
    await w.p.getByLabel("Ответственная сторона").selectOption("peer");
    const suggest = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
    await w.p.getByLabel("Дата и время").fill(suggest);
    await btn(w.p, "Отправить").click();
    await btn(t.p, "Подтвердить").click({ timeout: 20000 });
    await expect(w.p.getByText("Договорённость · Подтверждена")).toBeVisible({ timeout: 15000 });
    await shot(w.p, "light-dialog");
    await shot(t.p, "dark-dialog");
    const measurements = [];
    for (const [width, height] of [
      [320, 568],
      [360, 740],
      [390, 844],
      [430, 800],
      [390, 470],
      [1024, 720],
    ]) {
      await w.p.setViewportSize({ width, height });
      await w.p.getByLabel("Сообщение", { exact: true }).focus();
      const geometry = await w.p.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        bottom: document.querySelector(".comm-compose").getBoundingClientRect().bottom,
      }));
      assert.ok(
        geometry.page <= width && geometry.bottom <= height + 1,
        JSON.stringify({ width, height, geometry }),
      );
      measurements.push({ width, height, ...geometry });
    }
    await w.p.setViewportSize({ width: 390, height: 844 });
    await btn(t.p, "Выполнено").click();
    await expect(t.p.getByText("Договорённость · Выполнена")).toBeVisible();
    await btn(t.p, "Меню чата").click();
    await btn(t.p, "Завершить общение").click();
    await expect(w.p.getByLabel("Сообщение", { exact: true })).toHaveCount(0, { timeout: 15000 });
    const room = new URL(w.p.url()).pathname;
    await w.p.reload();
    await expect(w.p.getByText(first, { exact: true })).toBeVisible();
    await Promise.all([w.p.goto(origin + "/work/chats"), t.p.goto(origin + "/hire/chats")]);
    await expect(w.p.locator(".comm-row").first()).toBeVisible();
    await expect(t.p.locator(".comm-row").first()).toBeVisible();
    await shot(w.p, "light-list");
    await shot(t.p, "dark-list");
    await w.p.getByRole("link", { name: "Сохранённое", exact: true }).click();
    await expect(w.p.locator(".favorites .vacancy-card")).toHaveCount(2);
    await btn(w.p, "Полноэкранные карточки").click();
    await btn(w.p, "Следующая карточка").click();
    const deck = w.p.getByRole("region", { name: "Сохранённые карточки" });
    await expect(deck.getByText("Аналитик сервисных процессов", { exact: true })).toBeVisible();
    await deck.getByRole("link").first().click();
    await w.p.goBack();
    await expect(deck.getByText("Аналитик сервисных процессов", { exact: true })).toBeVisible();
    await deck.getByRole("button", { name: "Убрать из избранного" }).click();
    await btn(w.p, "Отменить").click();
    await expect(deck.getByText("Аналитик сервисных процессов", { exact: true })).toBeVisible();
    await shot(w.p, "light-saved");
    const vids = [w.p.video(), t.p.video()];
    await Promise.all([w.ctx.close(), t.ctx.close()]);
    for (const [i, name] of ["candidate", "employer"].entries())
      await rename(await vids[i].path(), resolve(dir, name + ".webm"));
    const container = compose("ps", "-q", "backend");
    for (const name of ["candidate", "employer"])
      execFileSync("docker", [
        "cp",
        resolve(dir, name + ".webm"),
        container + ":/tmp/" + name + ".webm",
      ]);
    compose(
      "exec",
      "-T",
      "backend",
      "ffmpeg",
      "-v",
      "error",
      "-y",
      "-i",
      "/tmp/candidate.webm",
      "-i",
      "/tmp/employer.webm",
      "-filter_complex",
      "hstack=inputs=2:shortest=1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "/tmp/communication.mp4",
    );
    execFileSync("docker", [
      "cp",
      container + ":/tmp/communication.mp4",
      resolve(dir, "communication.mp4"),
    ]);
    assert.deepEqual(errors, []);
    await writeFile(
      resolve(dir, "results.json"),
      JSON.stringify(
        {
          twoIndependentSessions: true,
          historyRestored: true,
          savedViewRestored: true,
          savedUndo: true,
          roomRoute: room.startsWith("/chats/"),
          measurements,
        },
        null,
        2,
      ),
    );
    console.log(
      "COMM-01,03,08,09,15: two signed independent sessions, message delivery, agreement and close passed.",
    );
  }
} finally {
  await browser.close();
}
