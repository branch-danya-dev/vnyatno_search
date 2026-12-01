import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildReview } from "./build.mjs";

function luminance(rgb) {
  const values = rgb
    .match(/[\d.]+/g)
    .slice(0, 3)
    .map(Number)
    .map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}

const directory = resolve(process.argv[2] || "test-results/ui04a");
const file = await buildReview(directory);
const browser = await chromium.launch({ executablePath: process.env.REVIEW_CHROME || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 840, height: 1100 } });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) failures.push(r.url());
  });
  await page.goto(pathToFileURL(file).href);
  const cards = page.locator(".vacancy-card");
  await expect(cards).toHaveCount(5);
  await page.evaluate(() => document.fonts.ready);
  for (const [theme, label] of [
    ["light", "Светлая"],
    ["dark", "Тёмная"],
  ]) {
    await page.getByRole("button", { name: label }).click();
    const colors = await cards.first().evaluate((el) => ({
      surface: getComputedStyle(el).backgroundColor,
      text: [
        ".vacancy-employer",
        "h2",
        ".vacancy-pay p",
        ".vacancy-pay small",
        ".vacancy-meta",
        ".vacancy-notes",
      ].map((selector) => getComputedStyle(el.querySelector(selector)).color),
    }));
    for (const color of colors.text) {
      const pair = [luminance(colors.surface), luminance(color)].sort((a, b) => a - b);
      assert.ok((pair[1] + 0.05) / (pair[0] + 0.05) >= 4.5, color + " on " + colors.surface);
    }
    for (const width of [320, 360, 375, 390, 430, 840]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      for (const card of await cards.all()) {
        const metrics = await card.evaluate((el) => {
          const rect = (selector) => el.querySelector(selector).getBoundingClientRect();
          const stage = el.getBoundingClientRect(),
            main = rect("a"),
            hit = rect(".vacancy-open"),
            circle = rect(".vacancy-open > span"),
            mark = rect("button");
          const title = el.querySelector("h2");
          return {
            width: stage.width,
            main: main.width,
            gap: stage.height - main.height,
            hit: hit.width,
            height: hit.height,
            circle: circle.width,
            mark: mark.width,
            markHeight: mark.height,
            overflow: el.scrollWidth - el.clientWidth,
            title: title.scrollHeight - title.clientHeight,
          };
        });
        assert.ok(
          metrics.main >= metrics.width - 2.1 && metrics.gap <= 2.1,
          JSON.stringify(metrics),
        );
        assert.ok(
          metrics.hit >= 44 &&
            metrics.height >= 44 &&
            metrics.circle === 34 &&
            metrics.mark >= 44 &&
            metrics.markHeight >= 44,
        );
        assert.equal(metrics.overflow, 0);
        assert.ok(metrics.title <= 1, JSON.stringify(metrics));
      }
    }
    await page.screenshot({
      path: resolve(directory, theme + ".png"),
      fullPage: true,
      animations: "disabled",
    });
  }
  await expect(cards.nth(1)).toContainText(/от 210\s000 ₽/);
  await expect(cards.nth(2)).toContainText(/до 4\s500 \$/);
  await expect(cards.nth(2)).toContainText("Внешняя вакансия · Jobicy");
  await expect(cards.nth(3)).toContainText("Вознаграждение пока не указано");
  await expect(cards.nth(4)).toContainText("Будущий доход не гарантирован");
  await page.setViewportSize({ width: 390, height: 844 });
  const first = cards.first(),
    mark = first.getByRole("button"),
    start = page.url();
  await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  assert.equal(page.url(), start);
  await expect(cards.nth(1).getByRole("button")).toHaveAttribute("aria-pressed", "false");
  await first.getByRole("link").click({ position: { x: 4, y: 18 } });
  await expect(page).toHaveURL(/#\/offers\/design$/);
  await page.getByRole("link", { name: "К предложениям", exact: false }).click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await mark.focus();
  await page.keyboard.press("Space");
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  const external = cards.nth(2);
  await external.locator(".vacancy-open").click();
  await expect(page).toHaveURL(/#\/external\/external$/);
  await page.goBack();
  await external.getByRole("link").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/external\/external$/);
  await page.goBack();
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await first.getByRole("link").evaluate((e) => getComputedStyle(e).transitionDuration),
    "0s",
  );
  assert.deepEqual(failures, []);
  console.log(
    "UI-04A: five examples, two themes, six widths, pointer/keyboard navigation, independent bookmarks, reduced motion and offline use passed.",
  );
} finally {
  await browser.close();
}
