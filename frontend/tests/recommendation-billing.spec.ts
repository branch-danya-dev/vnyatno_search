import { expect, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";
import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });
test.beforeEach(async ({ page }) => {
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: 'window.Telegram={WebApp:{initData:"fixture",platform:"android",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}',
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: loginFixture }));
});

test("saved search keeps edited conditions through access recheck", async ({ page }) => {
  let reads = 0;
  let available = true;
  let account = "1";
  const search = {
    id: "search-1",
    name: "Исходный поиск",
    mode: "work",
    filters: { q: "Аналитик" },
    source: null,
    active: false,
    notify: false,
  };
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account } }),
  );
  await page.route("**/api/v1/me/searches/search-1", (r) => {
    reads++;
    return available
      ? r.fulfill({ json: search })
      : r.fulfill({ status: 404, json: { error: { message: "Поиск недоступен." } } });
  });
  await page.route("**/api/v1/discovery/sources", (r) =>
    r.fulfill({ json: { resumes: [], offers: [] } }),
  );
  await page.goto("/searches/search-1/edit");
  const name = page.getByLabel("Название поиска");
  await name.fill("Изменённый поиск");
  await page.getByLabel("Поисковый запрос").fill("Продуктовый аналитик");
  await page.getByLabel("Мониторинг новых результатов").check();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(name).toHaveValue("Изменённый поиск");
  await expect(page.getByLabel("Поисковый запрос")).toHaveValue("Продуктовый аналитик");
  await expect(page.getByLabel("Мониторинг новых результатов")).toBeChecked();
  account = "2";
  await page.evaluate(() => {
    location.hash = "tgWebAppData=second-account";
  });
  await expect(name).toHaveValue("Исходный поиск");
  await expect(page.getByLabel("Мониторинг новых результатов")).not.toBeChecked();
  available = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert")).toContainText("Поиск недоступен.");
  await expect(name).toHaveCount(0);
});

test("notification preferences keep an unsaved frequency through refresh and reset for another account", async ({
  page,
}) => {
  let account = "1",
    reads = 0;
  const writes: unknown[] = [];
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account } }),
  );
  await page.route("**/api/v1/me/notification-preferences", (r) => {
    if (r.request().method() === "PUT") {
      writes.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    }
    reads++;
    return r.fulfill({
      json: {
        owner_id: Number(account),
        work: "off",
        hire: "off",
        incoming: false,
        changes: false,
        moderation: false,
        telegram: false,
        timezone: "UTC",
        quiet_from: null,
        quiet_to: null,
        reachable: true,
      },
    });
  });
  await page.goto("/notification-settings");
  const frequency = page.getByLabel("Подборки работы");
  await frequency.selectOption("weekly");
  await page.getByLabel("Тихие часы с").selectOption("22");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(frequency).toHaveValue("weekly");
  await expect(page.getByLabel("Тихие часы с")).toHaveValue("22");
  await page.getByLabel("Тихие часы до").selectOption("8");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect(page.getByText("Настройки сохранены.")).toBeVisible();
  expect(writes).toEqual([
    {
      work: "weekly",
      hire: "off",
      incoming: false,
      changes: false,
      moderation: false,
      telegram: false,
      timezone: "UTC",
      quiet_from: 22,
      quiet_to: 8,
    },
  ]);
  account = "2";
  await page.evaluate(() => {
    location.hash = "tgWebAppData=second-account";
  });
  await expect(frequency).toHaveValue("off");
  await expect(page.getByLabel("Тихие часы с")).toHaveValue("");
});

const config = {
  realm: "emulator",
  sales: false,
  enforce: false,
  transition_at: "2027-01-15T12:00:00Z",
  balance: null,
  last_reconciled: null,
};

test("saved notification preferences follow server changes without discarding newer input", async ({
  page,
}) => {
  let stored = {
    owner_id: 1,
    work: "off",
    hire: "off",
    incoming: false,
    changes: false,
    moderation: false,
    telegram: false,
    timezone: "UTC",
    quiet_from: null,
    quiet_to: null,
    reachable: true,
  };
  let reads = 0,
    writes = 0;
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/v1/me/notification-preferences", async (r) => {
    if (r.request().method() === "PUT") {
      writes++;
      stored = { ...stored, ...r.request().postDataJSON() };
      if (writes === 2) await pending;
    } else reads++;
    return r.fulfill({ json: stored });
  });
  await page.goto("/notification-settings");
  const frequency = page.getByLabel("Подборки работы");
  await frequency.selectOption("weekly");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect(page.getByText("Настройки сохранены.")).toBeVisible();
  await expect(frequency).toHaveValue("weekly");
  expect(stored.work).toBe("weekly");
  stored = { ...stored, work: "off" };
  const before = reads;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(frequency).toHaveValue("off");
  await frequency.selectOption("daily");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect.poll(() => writes).toBe(2);
  await frequency.selectOption("weekly");
  const beforeSave = reads;
  finish();
  await expect.poll(() => reads).toBeGreaterThan(beforeSave);
  await expect(frequency).toHaveValue("weekly");
  await expect(page.getByText("Настройки сохранены.")).toHaveCount(0);
  expect(stored.work).toBe("daily");
});
const finance = {
  config,
  version: null,
  metrics: {},
  tickets: [],
  payments: [],
  subscriptions: [],
  issues: [],
  audit: [],
};

test("finance can remove an existing transition date", async ({ page }) => {
  const writes: unknown[] = [];
  await page.route("**/api/v1/trust/staff/billing?*", (r) => r.fulfill({ json: finance }));
  await page.route("**/api/v1/trust/staff/billing/config", (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto("/trust/staff/billing");
  await page.getByLabel("Начало ограничений").fill("2027-02-01T10:00");
  await page.getByLabel("Начало ограничений").fill("");
  await page.getByRole("button", { name: "Сохранить доступность" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ transition_at: null });
});

test("a subscriber can retry an uncertain cancellation without losing paid access", async ({
  page,
}) => {
  let cancellation = "uncertain",
    writes = 0;
  await page.route("**/api/v1/billing", (r) =>
    r.fulfill({
      json: {
        plan: "plus",
        offer: null,
        purchasable: false,
        test: true,
        subscription: {
          id: "sub-1",
          state: "active",
          cancellation,
          price: 35,
          paid_until: "2027-01-15T12:00:00Z",
        },
      },
    }),
  );
  await page.route("**/api/v1/billing/payments?*", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/v1/billing/subscriptions/sub-1/cancel", (r) => {
    writes++;
    cancellation = "cancelled";
    return r.fulfill({ json: { state: "cancelled" } });
  });
  await page.goto("/billing");
  await expect(page.getByText("Ожидается сверка состояния продления")).toBeVisible();
  await page.getByRole("button", { name: "Повторить отключение автопродления" }).click();
  await expect(page.getByText("Автопродление отключено", { exact: true })).toBeVisible();
  await expect(page.getByText("Ваш тариф · внятно плюс", { exact: true })).toBeVisible();
  expect(writes).toBe(1);
});

test("finance availability draft survives refresh and clearing a scheduled transition is explicit", async ({
  page,
}) => {
  let reads = 0;
  let account = "1",
    permitted = true;
  const writes: unknown[] = [];
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account } }),
  );
  await page.route("**/api/v1/trust/staff/billing?*", (r) => {
    reads++;
    return permitted
      ? r.fulfill({ json: finance })
      : r.fulfill({
          status: 403,
          json: { error: { message: "Требуются полномочия финансового администратора." } },
        });
  });
  await page.route("**/api/v1/trust/staff/billing/config", (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto("/trust/staff/billing");
  const sales = page.getByLabel("Продажа новых подписок");
  const expectedDate = await page.evaluate((value) => {
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }, config.transition_at);
  await expect(page.getByLabel("Начало ограничений")).toHaveValue(expectedDate);
  await sales.check();
  await page.getByLabel("Начало ограничений").fill("2027-02-01T10:00");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(sales).toBeChecked();
  await expect(page.getByLabel("Начало ограничений")).toHaveValue("2027-02-01T10:00");
  await page.getByLabel("Начало ограничений").fill("");
  await page.getByRole("button", { name: "Сохранить доступность" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ sales: true, enforce: false, available: false, transition_at: null });
  await expect.poll(() => reads).toBe(3);
  await sales.check();
  account = "2";
  await page.evaluate(() => {
    location.hash = "tgWebAppData=second-account";
  });
  await expect(sales).not.toBeChecked();
  permitted = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert")).toContainText(
    "Требуются полномочия финансового администратора.",
  );
  await expect(sales).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Выполнить сверку" })).toHaveCount(0);
});
