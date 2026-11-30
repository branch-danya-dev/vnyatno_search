import { type BrowserContext, expect, type Route, test } from "@playwright/test";
import type { Profile } from "../src/profile/model";
import { loginFixture } from "./loginFixture";

import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });

const limits = { name: 80, headline: 140, about: 2000, skills: 20, skill: 40, city: 100 };
const example: Profile = {
  name: "Анна Тестова",
  headline: "Сервис-менеджер",
  about: "Развиваю поддержку рабочих мест.",
  city: "Казань",
  skills: ["Управление сервисом", "SQL"],
};

async function telegram(context: BrowserContext, theme: "light" | "dark" = "light") {
  await context.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram = { WebApp: { initData: 'profile-fixture', platform: 'android',
      colorScheme: '${theme}', isVersionAtLeast() { return false }, ready() {}, expand() {},
      onEvent() {}, offEvent() {} } };`,
    }),
  );
  await context.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: loginFixture }));
}

async function mockProfile(context: BrowserContext, initial: Profile | null = null) {
  let profile = initial;
  const api = { writes: 0, onPut: undefined as undefined | ((route: Route) => Promise<boolean>) };
  await context.route("**/api/v1/me/profile", async (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${loginFixture.access_token}`);
    if (route.request().method() === "PUT") {
      api.writes++;
      if (await api.onPut?.(route)) return;
      profile = route.request().postDataJSON();
    }
    await route.fulfill({ json: { profile, limits, suggested_name: "Анна" } });
  });
  return api;
}

test("create, reopen in hire mode, cancel and save edits", async ({ context, page }) => {
  await telegram(context);
  const api = await mockProfile(context);
  await page.goto("/work/profile");
  await page.getByRole("button", { name: "Заполнить профиль" }).click();
  await expect(page.getByLabel(/^Имя/)).toHaveValue("Анна");
  await page.getByLabel(/^Имя/).fill(example.name);
  await page.getByLabel(/^Профессиональный/).fill(example.headline);
  await page.getByLabel("О себе").fill(example.about);
  await page.getByLabel("Город").fill(example.city);
  await page.getByLabel("Навыки").fill("SQL");
  await page.getByLabel("Навыки").press("Enter");
  await page.getByLabel("Навыки").fill(" sql ");
  await page.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByRole("button", { name: "Удалить навык SQL" })).toHaveCount(1);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { name: example.name })).toBeVisible();
  await page.close();
  const next = await context.newPage();
  await next.goto("/hire/my");
  await next.getByRole("link", { name: "Мой профиль" }).click();
  await expect(next.getByRole("button", { name: "Ищу специалистов" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(next.getByText(example.name)).toBeVisible();
  await next.getByRole("button", { name: "Редактировать" }).click();
  await next.getByLabel(/^Имя/).fill("Отменено");
  await next.getByRole("button", { name: "Отмена" }).click();
  await expect(next.getByText(example.name)).toBeVisible();
  await next.getByRole("button", { name: "Редактировать" }).click();
  await next.getByRole("button", { name: "Удалить навык SQL" }).click();
  await next.getByLabel("Город").fill("");
  await next.getByLabel("О себе").fill("");
  await next.getByRole("button", { name: "Сохранить" }).click();
  await expect(next.getByRole("heading", { name: example.name })).toBeVisible();
  await expect(next.getByText("SQL")).toHaveCount(0);
  await expect(next.getByText(example.city)).toHaveCount(0);
  await expect(next.getByRole("heading", { name: "О себе" })).toHaveCount(0);
  await next.getByRole("link", { name: "← Моё" }).click();
  await expect(next).toHaveURL(/\/hire\/my$/);
  await next.getByRole("button", { name: "Ищу работу" }).click();
  await expect(next.getByRole("heading", { name: example.name })).toBeVisible();
  expect(api.writes).toBe(2);
});

test("field limits, network retry and duplicate submission", async ({ context, page }) => {
  await telegram(context);
  const api = await mockProfile(context);
  await page.goto("/work/profile");
  await page.getByRole("button", { name: "Заполнить профиль" }).click();
  const title = page.getByLabel(/^Профессиональный/);
  const save = page.getByRole("button", { name: "Сохранить", exact: true });
  await title.fill("   ");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Заполните");
  await title.fill("я".repeat(141));
  await save.click();
  await expect(page.getByRole("alert")).toContainText("140");
  expect(api.writes).toBe(0);
  await title.fill("Аналитик");
  api.onPut = async (route) => {
    await route.abort();
    return true;
  };
  await save.click();
  await expect(page.getByRole("alert")).toContainText("соединение");
  await expect(title).toHaveValue("Аналитик");
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  api.onPut = async () => {
    await gate;
    return false;
  };
  await save.click();
  await expect(page.getByRole("button", { name: "Сохранение…" })).toBeDisabled();
  await page.locator("form").evaluate((form) => (form as HTMLFormElement).requestSubmit());
  release();
  await expect(page.getByRole("heading", { name: "Анна" })).toBeVisible();
  expect(api.writes).toBe(2);
});

for (const theme of ["light", "dark"] as const) {
  test(`mobile profile card and form in ${theme}`, async ({ context, page }, info) => {
    await telegram(context, theme);
    await mockProfile(context, example);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/work/profile");
    await expect(page.getByRole("heading", { name: example.name })).toBeVisible();
    await expect(page.locator("html")).toHaveCSS("color-scheme", theme);
    await page.screenshot({ path: info.outputPath(`card-${theme}.png`) });
    await page.getByRole("button", { name: "Редактировать" }).click();
    await expect(page.getByLabel(/^Имя/)).toHaveValue(example.name);
    await page.screenshot({ path: info.outputPath(`form-${theme}.png`) });
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expect(page.getByRole("navigation")).toBeInViewport();
  });
}

test("opening the shell outside Telegram does not request a private profile", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/me/profile")) requests.push(req.url());
  });
  await page.route("https://telegram.org/js/**", (route) => route.fulfill({ body: "" }));
  await page.goto("/work/profile");
  await expect(page.getByRole("heading", { name: "Откройте профиль в Telegram" })).toBeVisible();
  expect(requests).toHaveLength(0);
});

test("expired protected session closes the shell and retry restores the profile", async ({
  context,
  page,
}) => {
  await telegram(context);
  let reads = 0;
  await context.route("**/api/v1/me/profile", (route) => {
    reads++;
    return route.fulfill(
      reads === 1 ? { status: 401 } : { json: { profile: null, limits, suggested_name: "Тест" } },
    );
  });
  await page.goto("/work/profile");
  await expect(page.getByRole("alert")).toContainText("Сессия истекла");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByText("@test_account")).toBeVisible();
  await expect(page.getByRole("button", { name: "Заполнить профиль" })).toBeVisible();
});

test("Telegram avatar and identity remain independent from professional edits", async ({
  context,
  page,
}) => {
  await telegram(context);
  const photo = "https://avatar.example.test/profile.svg";
  await context.route("**/api/v1/auth/telegram", (route) =>
    route.fulfill({
      json: {
        ...loginFixture,
        participant: { ...loginFixture.participant, photo_url: photo },
      },
    }),
  );
  await context.route(photo, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3"/></svg>',
    }),
  );
  await mockProfile(context, example);
  await page.goto("/work/profile");
  const avatar = page.locator(".telegram-identity img");
  await expect(avatar).toHaveAttribute("src", photo);
  await avatar.evaluate((img) => (img as HTMLImageElement).decode());
  await expect(page.locator(".account img")).toHaveAttribute("src", photo);
  await expect(page.getByRole("heading", { name: example.name })).toBeVisible();
  await expect(page.getByText("@test_account")).toBeVisible();
  await context.route(photo, (route) => route.abort());
  await page.reload();
  await expect(page.getByText("@test_account")).toBeVisible();
  await expect(page.locator(".telegram-identity svg")).toBeVisible();
});
