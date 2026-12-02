import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { grantReviewPeriod } from "./profile-fixture.mjs";
import { captureWorkspace } from "./ui-fix/production.mjs";

const origin = "http://127.0.0.1:8080",
  dir = resolve("test-results/profile-cards");
assert.equal(
  process.env.BOT_TOKEN,
  "ci-profile-fixture",
  "Use the isolated Compose review documented in docs/PROFILE_CARDS.md.",
);
assert.ok(
  process.env.CI === "true" || process.env.COMPOSE_PROJECT_NAME === "vnyatno-profile-review",
);
const headed = process.argv.includes("--open");
const workTitle = "Сервис-менеджер",
  secondTitle = "Руководитель развития сервисов и клиентской поддержки";
const textTitle = "Поддержка без повторов",
  visualTitle = "Пластика платинового кои";
async function fixture(uid) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: randomUUID(),
    user: JSON.stringify({ id: uid, first_name: "Александр" }),
  });
  const key = createHmac("sha256", "WebAppData").update(process.env.BOT_TOKEN).digest();
  params.set(
    "hash",
    createHmac("sha256", key)
      .update(
        [...params]
          .sort()
          .map(([k, v]) => k + "=" + v)
          .join("\n"),
      )
      .digest("hex"),
  );
  const launch = params.toString(),
    login = await fetch(origin + "/api/v1/auth/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ init_data: launch }),
    });
  assert.equal(login.status, 200);
  const token = (await login.json()).access_token;
  async function api(path, method = "GET", data, mime = "application/json") {
    const res = await fetch(origin + "/api/v1" + path, {
      method,
      headers: { Authorization: "Bearer " + token, "Content-Type": mime },
      body: data === undefined ? undefined : Buffer.isBuffer(data) ? data : JSON.stringify(data),
    });
    if (!res.ok) throw Error(method + " " + path + " " + res.status + " " + (await res.text()));
    return res.status === 204 ? null : res.json();
  }
  const collection = () => api("/me/resumes/collection");
  if (uid !== 8841 && uid !== 8842) return { launch, collection, api };
  if (uid === 8841) grantReviewPeriod(uid);
  const cv = "/me/resumes",
    own = "/me/portfolio/cases";
  async function resume(title) {
    let r = (await api(cv)).find((x) => x.position === title);
    if (r) return r;
    r = await api(cv, "POST");
    r = await api(cv + "/" + r.id + "?version=" + r.revision, "PUT", {
      ...r.data,
      first_name: "Александр",
      last_name: "Серов",
      position: title,
      salary: 170000,
      salary_period: "месяц",
      currency: "RUB",
      tax: "net",
      city: "Москва",
      formats: ["remote"],
      employment: ["full"],
      skills: ["ITSM", "SLA", "Процессы"],
      experience: [
        {
          company: "Сервисная команда",
          role: "Сервис-менеджер",
          start: "2020-01",
          end: "2024-12",
          current: false,
          duties: "Сопровождение сервисов",
          results: "Единый порядок передачи заявок",
        },
      ],
      about: "Выстраиваю поддержку, в которой понятны сроки, ответственность и результат.",
    });
    return api(cv + "/" + r.id + "/actions/publish?version=" + r.revision, "POST");
  }
  async function work(visual) {
    const title = visual ? visualTitle : textTitle;
    let r = (await api(own)).items.find((x) => x.card.title === title);
    if (r) return r;
    r = await api(own, "POST");
    let cover = null;
    if (visual) {
      const asset = await api(
        own + "/" + r.id + "/media?version=" + r.revision,
        "POST",
        await readFile("src/welcome/assets/platinum-koi.png"),
        "image/png",
      );
      cover = asset.id;
    }
    const data = {
      ...r.data,
      title,
      author: "Александр Серов",
      direction: visual ? "Предметный дизайн" : "Процессы",
      period: "2025",
      role: visual
        ? "Подготовил форму и материал для анимации."
        : "Разобрал причины повторных обращений и согласовал правила передачи задач.",
      summary: visual
        ? "Проработка материала и силуэта."
        : "Повторных обращений стало на 28% меньше за три месяца.",
      work_state: "finished",
      cover,
      blocks: visual
        ? [{ id: randomUUID(), kind: "image", asset: cover, caption: "Платиновый кои" }]
        : [{ id: randomUUID(), kind: "text", text: "Сравнили очереди до и после пилота." }],
    };
    r = await api(own + "/" + r.id + "?version=" + r.revision + "&step=0", "PUT", data);
    return visual
      ? r
      : api(own + "/" + r.id + "/actions/publish?confirm=true&version=" + r.revision, "POST");
  }
  const primary = await resume(workTitle),
    secondary = uid === 8841 ? await resume(secondTitle) : null;
  const visual = await work(true),
    text = await work(false);
  for (const [row, ids] of [
    [primary, [text.id, visual.id]],
    [secondary, [text.id]],
  ]) {
    if (!row) continue;
    const path = cv + "/" + row.id + "/portfolio",
      old = await api(path);
    if (JSON.stringify(old.items.map((i) => i.id)) !== JSON.stringify(ids))
      await api(path, "PUT", { version: old.version, ids });
  }
  return { launch, primary, secondary, visual, text, collection, api };
}
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ headless: !headed });
const errors = [];
async function open(person, theme, record = false) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: theme,
    deviceScaleFactor: 1,
    ...(record ? { recordVideo: { dir, size: { width: 390, height: 844 } } } : {}),
    storageState: {
      cookies: [],
      origins: [{ origin, localStorage: [{ name: "vnyatno.welcome.telegram.v1", value: "1" }] }],
    },
  });
  await ctx.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `const callbacks=new Set();window.Telegram={WebApp:{initData:${JSON.stringify(person.launch)},platform:"android",colorScheme:${JSON.stringify(theme)},ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return true},setBackgroundColor(){},setHeaderColor(){},setBottomBarColor(){},BackButton:{show(){},hide(){},onClick(f){callbacks.add(f)},offClick(f){callbacks.delete(f)}}}};window.addEventListener("review-back",()=>callbacks.forEach(f=>f()))`,
    }),
  );
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(origin + "/work/profile");
  return { p, ctx };
}
const button = (p, name) => p.getByRole("button", { name, exact: true });
const library = (p) => p.getByRole("button", { name: /^Кейсы/ }).click();
const current = (p, title) =>
  expect(p.getByRole("heading", { name: title, exact: true })).toBeVisible();
async function shot(p, theme, name) {
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: resolve(dir, theme + "-" + name + ".png"), animations: "disabled" });
}
async function pickCv(p, title) {
  await button(p, "Список резюме").click();
  await p.getByRole("button", { name: new RegExp(title) }).click();
  await current(p, title);
}
async function pickCase(p, title) {
  await button(p, "Список кейсов").click();
  await p.getByRole("button", { name: new RegExp(title) }).click();
  await current(p, title);
}
try {
  const paid = await fixture(8841),
    free = await fixture(8842),
    empty = await fixture(8843);
  if (headed) {
    const person = process.argv.includes("--free")
      ? free
      : process.argv.includes("--empty")
        ? empty
        : paid;
    const { p } = await open(person, process.argv.includes("--dark") ? "dark" : "light");
    await once(p, "close");
  } else {
    const measured = [];
    for (const theme of ["light", "dark"]) {
      const { p, ctx } = await open(paid, theme);
      await pickCv(p, workTitle);
      await shot(p, theme, "profile");
      await button(p, "Список резюме").click();
      await shot(p, theme, "resumes");
      await p.getByRole("button", { name: new RegExp(secondTitle) }).click();
      await current(p, secondTitle);
      await button(p, "Ещё резюме").click();
      await expect(button(p, "Создать на основе другого")).toBeVisible();
      await shot(p, theme, "plus");
      await library(p);
      await pickCase(p, textTitle);
      await shot(p, theme, "text");
      await pickCase(p, visualTitle);
      await expect(p.locator(".pc-visual img")).toBeVisible();
      await shot(p, theme, "visual");
      await p.getByRole("link", { name: "Открыть кейс", exact: true }).click();
      await current(p, visualTitle);
      await button(p, "← Мои кейсы").click();
      await current(p, visualTitle);
      await p.getByRole("link", { name: "Редактировать кейс" }).click();
      await button(p, "Основное").click();
      await expect(p.getByLabel("Название кейса", { exact: true })).toHaveValue(visualTitle);
      await button(p, "← Мои кейсы").click();
      await current(p, visualTitle);
      await button(p, "Список кейсов").click();
      await expect(p.getByRole("button", { name: new RegExp(textTitle) })).toBeVisible();
      await shot(p, theme, "case-list");
      await button(p, "Назад в профиль").click();
      await current(p, secondTitle);
      for (const [width, height, font] of [
        [320, 700, 100],
        [360, 740, 100],
        [390, 844, 100],
        [430, 820, 100],
        [320, 460, 100],
        [320, 500, 165],
      ]) {
        await p.setViewportSize({ width, height });
        await p.evaluate((v) => {
          document.documentElement.style.fontSize = v + "%";
        }, font);
        const m = await p.locator(".pc-home").evaluate((el) => ({
          width: el.clientWidth,
          scroll: el.scrollWidth,
          page: document.documentElement.scrollWidth,
          buttons: [...el.querySelectorAll(".pc-icon")]
            .filter((b) => b.tagName !== "SPAN")
            .map((b) => [b.offsetWidth, b.offsetHeight]),
        }));
        assert.ok(m.scroll <= m.width + 1 && m.page <= width);
        assert.ok(m.buttons.every(([w, h]) => w >= 44 && h >= 44));
        measured.push({ theme, width, height, font, ...m });
      }
      await p.emulateMedia({ reducedMotion: "reduce" });
      await library(p);
      await expect(p.locator(".pc-library")).toHaveCSS("transition-duration", "0s");
      await ctx.close();
      const freeView = await open(free, theme);
      await current(freeView.p, workTitle);
      await button(freeView.p, "Ещё резюме").click();
      await expect(freeView.p.getByRole("link", { name: "Посмотреть условия" })).toHaveAttribute(
        "href",
        "/billing",
      );
      await shot(freeView.p, theme, "free");
      await freeView.ctx.close();
      const e = await open(empty, theme);
      await expect(button(e.p, "Создать резюме")).toBeVisible();
      await shot(e.p, theme, "empty");
      await library(e.p);
      await current(e.p, "Первый кейс");
      await expect(button(e.p, "Добавить кейс")).toBeEnabled();
      await shot(e.p, theme, "empty-library");
      await e.ctx.close();
    }
    const { p, ctx } = await open(paid, "dark", true);
    await pickCv(p, workTitle);
    const header = p.locator(".app-header"),
      nav = p.locator(".bottom-nav");
    const stationary = await Promise.all([header.boundingBox(), nav.boundingBox()]);
    await library(p);
    await current(
      p,
      (await paid.collection()).case_ids[0] === paid.text.id ? textTitle : visualTitle,
    );
    await expect(p.locator(".pc-library h1")).toBeFocused();
    await p.evaluate(() => window.dispatchEvent(new Event("review-back")));
    await current(p, workTitle);
    await expect(p.locator(".pc-home h1")).toBeFocused();
    assert.deepEqual(await Promise.all([header.boundingBox(), nav.boundingBox()]), stationary);
    const session = await ctx.newCDPSession(p),
      box = await p.locator(".pc-home .pc-swipe").boundingBox(),
      y = box.y + box.height * 0.52;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width * 0.72, y }],
    });
    for (let i = 1; i <= 8; i++)
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: box.x + box.width * (0.72 - i * 0.065), y }],
      });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    assert.equal(new URL(p.url()).pathname, "/work/profile");
    await expect(p.getByRole("heading", { name: workTitle, exact: true })).toHaveCount(0);
    const video = p.video();
    await ctx.close();
    await rename(await video.path(), resolve(dir, "profile-cases-profile.webm"));
    await writeFile(resolve(dir, "measurements.json"), JSON.stringify(measured, null, 2));
    await captureWorkspace(open, paid, await fixture(8822), origin);
    assert.deepEqual(errors, []);
    console.log(
      "Profile acceptance passed: owner APIs and PostgreSQL, both themes, restored selections, viewport measurements, touch and reduced motion.",
    );
  }
} finally {
  await browser.close();
}
