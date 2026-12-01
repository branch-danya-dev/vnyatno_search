import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const directory = "test-results/ui04";
const widths = [320, 360, 375, 390, 430];

export async function captureCatalogs(browser, current, baseline, launch) {
  const measurements = [];
  const contents = new Map();
  await mkdir(directory, { recursive: true });
  const onest = await readFile(join(process.env.RUNNER_TEMP, "Onest.ttf"), "base64");
  for (const [revision, origin] of [
    ["before", baseline],
    ["after", current],
  ]) {
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: theme,
        reducedMotion: "reduce",
        storageState: {
          cookies: [],
          origins: [
            { origin, localStorage: [{ name: "vnyatno.welcome.telegram.v1", value: "1" }] },
          ],
        },
      });
      try {
        await context.route("https://telegram.org/js/**", (route) =>
          route.fulfill({
            contentType: "application/javascript",
            body: `window.Telegram={WebApp:{initData:${JSON.stringify(launch)},platform:'android',colorScheme:${JSON.stringify(theme)},ready(){},expand(){},isVersionAtLeast(){return false},onEvent(){},offEvent(){}}};`,
          }),
        );
        const page = await context.newPage();
        const screenshot = async (name) => {
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({
            path: join(directory, `${revision}-${theme}-${name}.png`),
            animations: "disabled",
          });
        };
        async function measure(screen) {
          for (const width of widths) {
            await page.setViewportSize({ width, height: 844 });
            const reading = await page.evaluate(() => {
              const area = document.querySelector(".scroll-area");
              const sheet = document.querySelector("dialog[open]");
              const heading = document.querySelector(".record-card h2");
              const control =
                sheet?.querySelector("select") || document.querySelector(".search-row input");
              return {
                document: document.documentElement.scrollWidth,
                page: area.scrollWidth - area.clientWidth,
                panel: sheet ? sheet.scrollWidth - sheet.clientWidth : 0,
                font: getComputedStyle(control).fontFamily,
                title: heading && getComputedStyle(heading).fontSize,
              };
            });
            measurements.push({ revision, theme, screen, width, ...reading });
            if (revision === "after") {
              assert.equal(reading.document, width, screen + " document width");
              assert.ok(
                reading.page <= 1 && reading.panel <= 1,
                JSON.stringify({ screen, width, ...reading }),
              );
              assert.match(reading.font, /Manrope/);
            }
          }
          await page.setViewportSize({ width: 390, height: 844 });
        }
        for (const [screen, route] of [
          ["feed", "/work/feed"],
          ["portfolio", "/work/portfolio?tab=all"],
        ]) {
          await page.goto(origin + route);
          const cards = page.locator(".record-card h2");
          await cards.first().waitFor();
          const titles = await cards.allTextContents();
          assert.ok(titles.length > 0);
          if (!contents.has(screen)) contents.set(screen, titles);
          else assert.deepEqual(titles, contents.get(screen), "matching PostgreSQL catalog");
          await measure(screen);
          await screenshot(screen);
          if (screen === "feed") {
            if (revision === "after" && theme === "light") {
              await page.evaluate(async (data) => {
                const font = new FontFace("Onest Review", `url(data:font/ttf;base64,${data})`, {
                  weight: "100 900",
                });
                await font.load();
                document.fonts.add(font);
              }, onest);
              const alternate = await page.addStyleTag({
                content:
                  ':root {--font:"Onest Review",sans-serif} body,input,button,select{font-family:var(--font)}',
              });
              await screenshot("onest");
              await alternate.evaluate((el) => el.remove());
            }
            await page.getByRole("button", { name: "Расширенные фильтры" }).click();
            await page.getByRole("dialog", { name: "Фильтры", exact: true }).waitFor();
            await measure("filters");
            await screenshot("filters");
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: "Расширенные фильтры" }).focus();
          }
        }
      } finally {
        await context.close();
      }
    }
  }
  await writeFile(join(directory, "widths.json"), JSON.stringify(measurements, null, 2));
  console.log(
    "UI-04: matched PostgreSQL catalog titles, both themes, five viewport widths; comparison font captured.",
  );
}
