import { expect, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";

import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });

test.beforeEach(async ({ page }) => {
  // Browser tests do not depend on connectivity to Telegram's CDN.
  await page.route("https://telegram.org/js/**", (route) => route.fulfill({ body: "" }));
});

test("all eight routes and bottom navigation in both modes", async ({ page }) => {
  await page.goto("/");
  for (const [mode, items] of [
    [
      "Ищу работу",
      [
        ["Лента", "/work/feed"],
        ["Портфолио", "/work/portfolio"],
        ["Моё", "/work/my"],
        ["Профиль", "/work/profile"],
      ],
    ],
    [
      "Ищу специалистов",
      [
        ["Специалисты", "/hire/specialists"],
        ["Найм", "/hire/hiring"],
        ["Моё", "/hire/my"],
        ["Команда", "/hire/team"],
      ],
    ],
  ] as const) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    const nav = page.getByRole("navigation");
    await expect(nav.getByRole("link")).toHaveCount(4);
    for (const [name, path] of items) {
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new URL(path, "http://127.0.0.1:4173").href);
      await expect(page).toHaveTitle(`${name} · внятно`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
    }
  }
});

test("deep links, independent mode history, reload, back and unknown route", async ({ page }) => {
  await page.goto("/work/portfolio");
  await page.getByRole("button", { name: "Ищу специалистов" }).click();
  await page.getByRole("link", { name: "Команда" }).click();
  await page.getByRole("button", { name: "Ищу работу" }).click();
  await expect(page).toHaveURL(/\/work\/portfolio$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("За словами — дело.");
  await page.getByRole("button", { name: "Ищу специалистов" }).click();
  await expect(page).toHaveURL(/\/hire\/team$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/work\/portfolio$/);
  await page.goto("/unknown");
  await expect(page).toHaveURL(/\/work\/portfolio$/);
});

test("Telegram SDK theme, safe area, stable viewport and authentication retry", async ({
  page,
}) => {
  await page.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
      document.documentElement.style.setProperty('--tg-viewport-stable-height', '700px');
      document.documentElement.style.setProperty('--tg-safe-area-inset-top', '12px');
      document.documentElement.style.setProperty('--tg-content-safe-area-inset-top', '8px');
      document.documentElement.style.setProperty('--tg-theme-bg-color', '#352049');
      document.documentElement.style.setProperty('--tg-theme-button-color', '#ee00aa');
      window.Telegram = { WebApp: {
        isVersionAtLeast() { return true },
        setHeaderColor(color) { document.body.dataset.header = color },
        setBackgroundColor(color) { document.body.dataset.background = color },
        setBottomBarColor(color) { document.body.dataset.bottom = color },
        initData: 'signed-fixture', platform: 'android', colorScheme: 'dark',
        ready() { document.body.dataset.ready = 'yes' }, expand() {},
        onEvent(name, cb) { window.addEventListener(name, cb) },
        offEvent(name, cb) { window.removeEventListener(name, cb) }
      }};
    `,
    }),
  );
  let requests = 0;
  await page.route("**/api/v1/discovery/sources", (route) =>
    route.fulfill({ json: { resumes: [], offers: [] } }),
  );
  await page.route("**/api/v1/discovery/offers?*", (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, size: 20 } }),
  );
  await page.route("**/api/v1/auth/telegram", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ init_data: "signed-fixture" });
    requests++;
    await route.fulfill(requests === 1 ? { status: 503 } : { json: loginFixture });
  });
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-ready", "yes");
  await expect(page.locator("html")).toHaveAttribute("data-telegram-theme", "dark");
  await expect(page.getByRole("alert")).toContainText("Сервер входа");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator("body")).toHaveAttribute("data-header", "#0d0d0d");
  await page.getByRole("button", { name: "Повторить" }).click();
  const activeMode = page.getByRole("button", { name: "Ищу работу", pressed: true });
  const activeTab = page.getByRole("navigation").locator('a[aria-current="page"]');
  await expect(page.locator(".app")).toHaveCSS("background-color", "rgb(17, 17, 17)");
  await expect(activeMode).toHaveCSS("color", "rgb(17, 17, 17)");
  await expect(activeTab).toHaveCSS("color", "rgb(245, 245, 245)");
  await expect(page.locator("body")).toHaveAttribute("data-header", "#111111");
  await expect(page.locator("body")).toHaveAttribute("data-bottom", "#111111");
  await expect(page.locator(".app")).toHaveCSS("height", "700px");
  await expect(page.locator(".app")).toHaveCSS("padding-top", "20px");
  await page.evaluate(() => {
    const app = window.Telegram?.WebApp;
    if (app) app.colorScheme = "light";
    window.dispatchEvent(new Event("themeChanged"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-telegram-theme", "light");
  await expect(page.locator(".app")).toHaveCSS("background-color", "rgb(247, 247, 245)");
  await expect(activeMode).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(activeTab).toHaveCSS("color", "rgb(17, 17, 17)");
  await expect(page.locator("body")).toHaveAttribute("data-header", "#f7f7f5");
  await expect(page.locator("body")).toHaveAttribute("data-background", "#f7f7f5");
  await expect(page.locator("body")).toHaveAttribute("data-bottom", "#f7f7f5");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => requests).toBe(2);
});

test("ordinary browser follows system theme and keeps navigation available at 320px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/hire/my");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Всё, что откликнулось.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(page.getByRole("navigation")).toBeInViewport();
  await expect(page.locator(".app")).toHaveCSS("background-color", "rgb(17, 17, 17)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator(".app")).toHaveCSS("background-color", "rgb(247, 247, 245)");
});
