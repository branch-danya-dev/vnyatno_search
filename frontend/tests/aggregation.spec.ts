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

const source = {
  code: "fixture-a",
  name: "Источник приёмки",
  status: "active",
  permission: "confirmed",
  material_scope: "Публичные вакансии",
  terms_url: "https://jobs.example.org/terms",
  interval_hours: 6,
  last_success: null,
  last_attempt: null,
  failure: null,
  active_count: 2,
  latest: null,
};

test("source period draft survives access recheck, but resets for another account", async ({
  page,
}) => {
  let account = "1";
  let reads = 0;
  let permitted = true;
  let interval = 6;
  let release = () => {};
  const saved = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writes: unknown[] = [];
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account } }),
  );
  await page.route("**/trust/staff/vacancy-sources", (r) => {
    reads++;
    return permitted
      ? r.fulfill({ json: { role: "admin", items: [{ ...source, interval_hours: interval }] } })
      : r.fulfill({ status: 403, json: { error: { message: "Доступ ограничен." } } });
  });
  await page.route("**/trust/staff/vacancy-sources/fixture-a/runs?*", (r) =>
    r.fulfill({ json: [] }),
  );
  await page.route("**/trust/staff/vacancy-sources/fixture-a", async (r) => {
    writes.push(r.request().postDataJSON());
    interval = r.request().postDataJSON().hours;
    await saved;
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto("/trust/staff/sources");
  const period = page.getByLabel("Период обновления, ч", { exact: true });
  await period.fill("12");
  await page.getByRole("button", { name: "История запусков", exact: true }).click();
  await expect(page.getByText("Запусков пока нет.")).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(period).toHaveValue("12");
  await expect(page.getByText("Запусков пока нет.")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить период", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ action: "schedule", hours: 12 });
  await period.fill("18");
  release();
  await expect.poll(() => reads).toBe(3);
  await expect(period).toHaveValue("18");

  account = "2";
  await page.evaluate(() => {
    location.hash = "tgWebAppData=second-account";
  });
  await expect(period).toHaveValue("12");
  await expect(page.getByText("Запусков пока нет.")).toHaveCount(0);
  permitted = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert")).toContainText("Доступ ограничен.");
  await expect(period).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Запустить синхронизацию" })).toHaveCount(0);
});

const vacancyId = "10000000-0000-4000-8000-000000000001";
const vacancy = {
  id: vacancyId,
  team_name: "Внешний работодатель",
  external_source: "fixture-a",
  source_name: source.name,
  published_at: null,
  fields: {
    title: "Инженер интеграций",
    description: '<img src="https://evil.example/track" onerror="alert(1)">Текст объявления',
    location: "Пермь",
  },
  url: "https://jobs.example.org/opening/1",
  apply_url: null,
  sources: [{ name: source.name, url: "https://jobs.example.org/opening/1" }],
};

test("external detail uses explicit private outbound navigation and withdraws controls on closure", async ({
  page,
  context,
}) => {
  let visible = true;
  let outbound = 0;
  const mutations: string[] = [];
  await page.route("**/external-vacancies/" + vacancyId, (r) =>
    visible
      ? r.fulfill({ json: vacancy })
      : r.fulfill({ status: 404, json: { error: { message: "Вакансия больше недоступна." } } }),
  );
  await page.route("**/favorites/work/states", (r) =>
    r.fulfill({ json: { items: [{ kind: "external", id: vacancyId, saved: false }] } }),
  );
  await context.route("https://jobs.example.org/**", (r) => {
    outbound++;
    expect(r.request().headers().referer).toBeUndefined();
    expect(r.request().url()).toBe(vacancy.url);
    return r.fulfill({ body: "Оригинал объявления", contentType: "text/plain;charset=utf-8" });
  });
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/interactions") && r.method() !== "GET") mutations.push(r.url());
  });
  await page.goto("/external/" + vacancyId);
  await expect(page.getByRole("heading", { name: vacancy.fields.title })).toBeVisible();
  await expect(page.getByText("Вознаграждение пока не указано")).toBeVisible();
  await expect(page.getByText("Этапы отбора и тестовое задание · Не указано")).toBeVisible();
  await expect(page.locator("img[src*='evil.example']")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Откликнуться" })).toHaveCount(0);
  expect(outbound).toBe(0);
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "К вакансии", exact: true }).click();
  const destination = await popup;
  await destination.waitForURL(vacancy.url);
  await destination.close();
  expect(outbound).toBe(1);
  expect(mutations).toEqual([]);
  await page.getByText("Дополнительные действия", { exact: true }).click();
  await page.getByText("Пожаловаться", { exact: true }).click();
  await page.getByLabel("Описание (по желанию)").fill("Описание внешнего материала");
  visible = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert")).toContainText("Вакансия больше недоступна.");
  await expect(page.getByRole("link", { name: "К вакансии", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Описание (по желанию)")).toHaveCount(0);
});

test("source and unknown-pay filters use the common server catalog and survive reopening", async ({
  page,
}) => {
  const queries: URLSearchParams[] = [];
  await page.route("**/discovery/sources", (r) => r.fulfill({ json: { offers: [], resumes: [] } }));
  await page.route("**/vacancy-sources", (r) =>
    r.fulfill({ json: [{ code: "jobicy", name: "Jobicy" }] }),
  );
  await page.route("**/discovery/offers?*", (r) => {
    queries.push(new URL(r.request().url()).searchParams);
    return r.fulfill({ json: { items: [], total: 0, page: 1, size: 16 } });
  });
  await page.goto("/work/feed");
  await page.getByRole("button", { name: "Работа", exact: true }).click();
  await page.getByRole("button", { name: "Расширенные фильтры" }).click();
  await page.getByLabel("Источник вакансий").selectOption("jobicy");
  await page.getByText("Оплата", { exact: true }).click();
  await page.getByLabel("Показывать вакансии без указанной зарплаты").selectOption("true");
  await page.getByLabel("Желаемая оплата от").fill("100000");
  await page.getByLabel("Валюта (код)").fill("RUB");
  await page.getByLabel("Налоги", { exact: true }).selectOption("net");
  await page.getByLabel("Период оплаты").selectOption("месяц");
  await page.getByRole("button", { name: "Применить", exact: true }).click();
  await expect.poll(() => queries.at(-1)?.get("origin")).toBe("jobicy");
  expect(queries.at(-1)?.get("include_unknown_pay")).toBe("true");
  expect(queries.at(-1)?.get("salary")).toBe("100000");
  await page.reload();
  await page.getByRole("button", { name: "Расширенные фильтры" }).click();
  await expect(page.getByLabel("Источник вакансий")).toHaveValue("jobicy");
  await expect(page.getByLabel("Показывать вакансии без указанной зарплаты")).toHaveValue("true");
});
