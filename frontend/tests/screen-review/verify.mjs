import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { directory, site } from "./build.mjs";
import { movie, sheet, swipe } from "./evidence.mjs";

const offline = process.argv.includes("--offline");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const server = offline
  ? null
  : spawn(python, ["-B", "serve.py", "--port", "0", "--test-info"], {
      cwd: site,
      stdio: ["ignore", "pipe", "inherit"],
    });
const fixture = server ? JSON.parse(String((await once(server.stdout, "data"))[0])) : null;
const origin = fixture ? fixture.url : pathToFileURL(resolve(directory, "screen-cards.html")).href;
const browser = await chromium.launch({ executablePath: process.env.REVIEW_CHROME || undefined });
const types = ["job", "project", "resume", "visual", "analytic", "text"];
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  deviceScaleFactor: 1,
});
const page = await ctx.newPage(),
  cdp = await ctx.newCDPSession(page);
await page.addInitScript(() => {
  const webApp = {
    initData: "",
    platform: "android",
    colorScheme: "light",
    isVerticalSwipesEnabled: true,
    isVersionAtLeast: () => true,
    disableVerticalSwipes() {
      this.isVerticalSwipesEnabled = false;
    },
    enableVerticalSwipes() {
      this.isVerticalSwipesEnabled = true;
    },
  };
  window.Telegram = { WebApp: webApp };
});
const problems = [],
  reads = [],
  writes = [];
page.on("pageerror", (e) => problems.push(e.message));
page.on("request", (r) => {
  if (r.url().includes("/api/catalog")) reads.push(r.url());
  if (r.method() === "PUT" || r.method() === "DELETE") writes.push(r.url());
});
const active = page.locator('.sc-slide[data-current="true"] .sc-card');
const nav = (name) =>
  page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
const btn = (name) => page.getByRole("button", { name, exact: true });
const next = () => btn("Следующая карточка").click();
const prev = () => btn("Предыдущая карточка").click();
const settled = () =>
  page.waitForFunction(() => {
    const e = document.querySelector(".sc-viewport");
    return (
      e &&
      (e.dataset.flow === "true" ||
        Math.abs(e.scrollTop / e.clientHeight - Math.round(e.scrollTop / e.clientHeight)) < 0.003)
    );
  });
async function current(type) {
  try {
    await expect(active).toHaveAttribute("data-variant", type);
  } catch (error) {
    const info = await page.locator(".sc-viewport").evaluateAll((els) =>
      els.map((el) => ({
        flow: el.dataset.flow,
        height: el.clientHeight,
        top: el.scrollTop,
        current: el.querySelector('[data-current="true"]')?.textContent?.slice(0, 140),
        visible: document.visibilityState,
        hash: location.hash,
      })),
    );
    console.error("Card transition", info);
    throw error;
  }
  await settled();
}
const summary = [];
async function capture(type, theme) {
  await current(type);
  for (const width of [320, 360, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await settled();
    const m = await active.evaluate((el) => {
      const view = document.querySelector(".sc-viewport"),
        link = el.querySelector(".sc-link"),
        btn = el.querySelector(".sc-bookmark"),
        arrow = el.querySelector(".sc-arrow");
      return {
        pageWidth: document.documentElement.scrollWidth,
        overflow: el.scrollWidth - el.clientWidth,
        height: view.clientHeight,
        card: el.offsetHeight,
        flow: view.dataset.flow,
        arrow: [arrow.offsetWidth, arrow.offsetHeight],
        circle: arrow.firstElementChild.offsetWidth,
        mark: [btn.offsetWidth, btn.offsetHeight],
        linkOverflow: link.scrollHeight - link.clientHeight,
      };
    });
    assert.equal(m.pageWidth, width);
    assert.ok(m.overflow <= 1);
    assert.deepEqual(m.mark, [44, 44]);
    assert.deepEqual(m.arrow, [44, 44]);
    assert.equal(m.circle, 34);
    if (m.flow === "false") {
      assert.ok(Math.abs(m.height - m.card) <= 1);
      assert.ok(m.linkOverflow <= 1, JSON.stringify(m));
    }
    summary.push({ theme, type, width, ...m });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settled();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: resolve(directory, theme + "-" + type + ".png"),
    animations: "disabled",
  });
}
try {
  await page.goto(origin);
  await current("job");
  await expect
    .poll(() => page.evaluate(() => window.Telegram.WebApp.isVerticalSwipesEnabled))
    .toBe(false);
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") {
      await btn("Тёмная тема").click();
      await btn("Ищу работу").click();
      await nav("Лента");
      await prev();
    }
    await capture("job", theme);
    await next();
    await capture("project", theme);
    await btn("Ищу специалистов").click();
    await btn("Резюме").click();
    await capture("resume", theme);
    await btn("Ищу работу").click();
    await nav("Портфолио");
    if (theme === "dark") {
      await prev();
      await current("analytic");
      await prev();
    }
    await capture("visual", theme);
    await next();
    await capture("analytic", theme);
    await next();
    await capture("text", theme);
    await sheet(ctx, directory, theme, types);
  }
  await nav("Лента");
  await current("project");
  const mark = active.getByRole("button");
  const start = page.url();
  await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  assert.equal(page.url(), start);
  await active.locator(".sc-arrow").click();
  await expect(page).toHaveURL(/#\/offers\/project$/);
  await expect
    .poll(() => page.evaluate(() => window.Telegram.WebApp.isVerticalSwipesEnabled))
    .toBe(true);
  await btn("← Назад").click();
  await current("project");
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await btn("Расширенные фильтры").click();
  await page.keyboard.press("Escape");
  await current("project");
  await next();
  await current("job");
  await expect(active).toContainText("Внешняя вакансия · Jobicy");
  await expect(active).not.toContainText("Этапов отбора");
  await active.getByRole("link").press("Enter");
  await expect(page).toHaveURL(/#\/external\/outside$/);
  await expect(page.getByRole("link", { name: /сайт источника/ })).toBeVisible();
  await page.goBack();
  await current("job");
  const search = page.getByRole("searchbox");
  await search.fill("несуществующий запрос");
  await expect(page.getByText("По этим условиям ничего не найдено.")).toBeVisible();
  await search.fill("планировщик");
  await expect(active).toContainText("Планировщик смен");
  await expect(page.locator(".sc-pager")).toContainText("1 / 1");
  await search.fill("");
  await current("job");
  await btn("Расширенные фильтры").click();
  await page.getByRole("combobox").selectOption("Удалённо");
  await btn("Применить").click();
  await current("project");
  await btn("Расширенные фильтры").click();
  await page.getByRole("combobox").selectOption("");
  await btn("Применить").click();
  await current("job");
  await page.setViewportSize({ width: 320, height: 470 });
  await expect(page.locator(".sc-viewport")).toHaveAttribute("data-flow", "true");
  await next();
  await current("project");
  await page.setViewportSize({ width: 390, height: 844 });
  await prev();
  await current("job");
  await page.locator(".sc-viewport").focus();
  await page.keyboard.press("ArrowDown");
  await current("project");
  await page.locator(".sc-viewport").hover();
  await page.mouse.wheel(0, -550);
  await current("job");
  const bounds = () =>
    page.evaluate(() =>
      [".sc-head", ".sc-nav"].map((s) => document.querySelector(s).getBoundingClientRect().y),
    );
  const before = await bounds();
  const writesBefore = writes.length;
  await movie(page, ctx, directory, async () => {
    await swipe(page, cdp);
    await current("project");
    await swipe(page, cdp, false);
    await current("job");
    await nav("Портфолио");
    await current("text");
    await swipe(page, cdp, false);
    await current("analytic");
    await swipe(page, cdp, false);
    await current("visual");
  });
  assert.deepEqual(await bounds(), before);
  assert.equal(writes.length, writesBefore);
  await expect(page).toHaveURL(/#\/work\/portfolio$/);
  await btn("Ищу специалистов").click();
  await btn("Кейсы").click();
  await current("visual");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await active.locator(".sc-link").evaluate((e) => getComputedStyle(e).transitionDuration),
    "0s",
  );
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--tg-viewport-stable-height", "560px"),
  );
  await expect
    .poll(() => page.locator(".sc-app").evaluate((e) => e.getBoundingClientRect().height))
    .toBe(560);
  const portrait = await active.locator(".sc-media img").evaluate(async (img) => {
    const before = img.closest("article").getBoundingClientRect().height,
      original = img.src;
    img.src =
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="800"><rect width="160" height="800" fill="gray"/></svg>';
    await img.decode();
    const after = img.closest("article").getBoundingClientRect().height;
    const fit = getComputedStyle(img).objectFit;
    img.src = original;
    await img.decode();
    return { before, after, fit };
  });
  assert.equal(portrait.before, portrait.after);
  assert.equal(portrait.fit, "contain");
  if (fixture) {
    await active.getByRole("link").click();
    await expect(page).toHaveURL(/#\/portfolio\/visual$/);
    execFileSync(python, [
      "-c",
      "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('UPDATE records SET visible=0 WHERE id=?',('visual',)); c.commit(); c.close()",
      fixture.database,
    ]);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByRole("alert")).toHaveText("Материал недоступен.");
    await btn("← Назад").click();
    await current("analytic");
    assert.equal((await ctx.request.get(origin + "media/koi.png")).status(), 404);
    await nav("Специалисты");
    await current("resume");
    await btn("Ищу работу").click();
    await expect(page).toHaveURL(/#\/work\/portfolio$/);
    await expect(btn("Ищу работу")).toHaveAttribute("aria-pressed", "true");
    await nav("Лента");
    await expect(page).toHaveURL(/#\/work\/feed$/);
    await current("job");
    let release;
    const deferred = new Promise((r) => {
      release = r;
    });
    let completed;
    const finished = new Promise((resolve) => {
      completed = resolve;
    });
    const slowFeedQuery = (url) => {
      const params = new URL(url).searchParams;
      return params.get("catalog") === "feed" && params.get("q") === "артель";
    };
    await page.route("**/api/catalog?**", async (route) => {
      if (slowFeedQuery(route.request().url())) {
        await deferred;
        await route.continue().catch(() => {});
        completed();
      } else await route.continue();
    });
    const slow = page.waitForRequest((request) => slowFeedQuery(request.url()));
    await page.getByRole("searchbox").fill("артель");
    await slow;
    await page.getByRole("searchbox").fill("northline");
    await expect(active).toContainText("Northline Labs");
    release();
    await finished;
    await expect(active).toContainText("Northline Labs");
  }
  assert.deepEqual(problems, []);
  if (!offline) {
    assert.ok(reads.some((u) => u.includes("offset=2")));
    assert.ok(writes.some((u) => u.endsWith("/marks/work/project")));
  }
  await writeFile(resolve(directory, "measurements.json"), JSON.stringify(summary, null, 2));
  console.log(
    "UI-04B passed: 6 compositions × 2 themes × 5 widths; touch, wheel, keyboard, bookmarks, database pagination, restoration and short viewport.",
  );
} finally {
  await ctx.close();
  await browser.close();
  server?.kill();
}
