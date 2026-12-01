import { expect, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";

import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });

test.beforeEach(async ({ page }) => {
  await page.route("https://telegram.org/js/**", (route) => route.fulfill({ body: "" }));
});

test("responsive navigation, source typeface and clean console on every route", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/work/feed");
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() => document.fonts.check('700 18px "Manrope Variable"', "внятно")),
  ).toBe(true);
  for (const width of [320, 390, 799, 800, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const nav = page.getByRole("navigation");
    await expect(nav).toBeInViewport();
    await expect(nav.getByRole("link")).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.locator(".editorial-rail, .app-header .brand")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Уведомления/ })).toBeVisible();
    if (width < 800) {
      for (const el of await page
        .locator("main button, .bottom-nav a, .header-actions a, .search-field input")
        .all()) {
        if (!(await el.isVisible())) continue;
        const box = await el.boundingBox();
        expect(Math.round((box?.width ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
        expect(Math.round((box?.height ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
      }
    }
    if (width === 390 || width === 1440)
      await page.screenshot({ path: info.outputPath(`feed-${width}.png`) });
  }
  for (const mode of ["Ищу работу", "Ищу специалистов"]) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    const links = page.getByRole("navigation").getByRole("link");
    for (const link of await links.all()) {
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  }
  await page.goto("/hire/my/profile");
  await expect(page.getByRole("heading", { name: "Откройте профиль в Telegram" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("dialog dismisses with Escape, returns focus, and respects reduced motion", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/work/my");
  const trigger = page.getByRole("button", { name: /Как это работает/ });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: info.outputPath("about-desktop.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(
    await page
      .locator(".modes")
      .evaluate((el) => getComputedStyle(el, "::before").transitionDuration),
  ).toBe("0s");
  await trigger.click();
  await dialog.getByRole("button", { name: "Ищу специалистов" }).click();
  await expect(page).toHaveURL(/\/hire\/specialists$/);
});

test("Telegram BackButton cancels editing before leaving the nested profile", async ({ page }) => {
  await page.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
    const listeners = new Set();
    window.Telegram = { WebApp: {
      initData: "ui-test", platform: "ios", colorScheme: "light", ready() {}, expand() {},
      isVersionAtLeast() { return true }, onEvent() {}, offEvent() {},
      setBackgroundColor() {}, setHeaderColor() {}, setBottomBarColor() {},
      BackButton: { show() {}, hide() {}, onClick(fn) { listeners.add(fn) }, offClick(fn) { listeners.delete(fn) } }
    }};
    window.addEventListener("test-telegram-back", () => [...listeners].forEach(fn => fn()));
  `,
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: loginFixture }));
  await page.goto("/hire/my/profile");
  await page.getByRole("button", { name: "Настройки аккаунта" }).click();
  await page.getByRole("button", { name: "Изменить имя" }).click();
  const field = page.getByLabel("Отображаемое имя");
  await field.focus();
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("Missing visual viewport");
    Object.defineProperty(viewport, "height", { value: 480, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator(".app")).toHaveCSS("height", "480px");
  await page.getByRole("button", { name: "Сохранить", exact: true }).scrollIntoViewIfNeeded();
  const bounds = await page.getByRole("button", { name: "Сохранить", exact: true }).boundingBox();
  const dialog = await page.getByRole("dialog").boundingBox();
  expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual(
    (dialog?.y ?? 0) + (dialog?.height ?? 0) + 1,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("test-telegram-back")));
  await expect(page.getByRole("button", { name: "Изменить имя" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("test-telegram-back")));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("test-telegram-back")));
  await expect(page).toHaveURL(/\/hire\/saved$/);
});
