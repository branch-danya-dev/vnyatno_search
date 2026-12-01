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
test("rules acceptance uses the displayed version and staff entry follows server permissions", async ({
  page,
}) => {
  let acknowledged = false;
  await page.route("**/trust/me", (r) => r.fulfill({ json: { role: "member", limits: [] } }));
  await page.route("**/trust/requests?*", (r) =>
    r.fulfill({ json: { items: [], more: false, page: 1 } }),
  );
  await page.route("**/trust/rules", (r) =>
    r.fulfill({ json: { version: 3, body: "Прозрачные условия", acknowledged } }),
  );
  await page.route("**/trust/rules/3/ack", (r) => {
    expect(r.request().method()).toBe("PUT");
    acknowledged = true;
    return r.fulfill({ json: { version: 3, acknowledged } });
  });
  await page.goto("/trust");
  await expect(page.getByText("Обращений пока нет.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Пространство модерации" })).toHaveCount(0);
  await page.getByText("Правила площадки · версия 3").click();
  await page.getByRole("button", { name: "Подтвердить ознакомление" }).click();
  await expect(page.getByText("Ознакомление подтверждено")).toBeVisible();
});
test("direct staff route renders a denial; filtering uses server requests", async ({ page }) => {
  let member = true;
  await page.route("**/trust/staff/requests?*", (r) =>
    member
      ? r.fulfill({ status: 403, json: { error: { message: "Доступ ограничен." } } })
      : r.fulfill({ json: { items: [], more: false, page: 1 } }),
  );
  await page.goto("/trust/staff");
  await expect(page.getByRole("alert")).toContainText("Доступ ограничен.");
  member = false;
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByText("Записей пока нет.")).toBeVisible();
  const query = page.waitForRequest(
    (r) => new URL(r.url()).searchParams.get("status") === "rejected",
  );
  await page.getByLabel("Статус обращения").selectOption("rejected");
  await query;
});

test("moderator keeps an unsent decision when returning to refreshed case details", async ({
  page,
}) => {
  const rid = "10000000-0000-4000-8000-000000000001";
  let reads = 0;
  await page.route("**/trust/staff/requests/" + rid, (r) => {
    reads++;
    return r.fulfill({
      json: {
        id: rid,
        kind: "report",
        target_kind: "offer",
        target: "source",
        status: "reviewing",
        category: "pay",
        scope: "",
        revision: 1,
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
        messages: [],
        history: [],
        measures: [],
      },
    });
  });
  await page.goto("/trust/staff/" + rid);
  const reason = page.getByLabel("Основание решения", { exact: true });
  await reason.fill("Сравнены первоначальные условия и пояснение работодателя.");
  await page.getByLabel("Решение", { exact: true }).selectOption("confirmed");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(reason).toHaveValue("Сравнены первоначальные условия и пояснение работодателя.");
  await expect(page.getByLabel("Решение", { exact: true })).toHaveValue("confirmed");
});

test("member keeps an unsent report while source visibility is rechecked", async ({ page }) => {
  const cid = "20000000-0000-4000-8000-000000000001";
  let reads = 0;
  let visible = true;
  let account = "1";
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account } }),
  );
  await page.route("**/api/v1/portfolio/cases/*", (r) => {
    reads++;
    if (!visible)
      return r.fulfill({ status: 404, json: { error: { message: "Кейс недоступен." } } });
    return r.fulfill({
      json: {
        id: cid,
        status: "published",
        own: false,
        resumes: [],
        data: {
          title: "Исследование",
          author: "Автор",
          direction: "Аналитика",
          work_state: "ongoing",
          period: "",
          summary: "Описание",
          role: "Автор",
          skills: [],
          cover: null,
          blocks: [],
        },
      },
    });
  });
  await page.route("**/favorites/work/states", (r) => r.fulfill({ json: { items: [] } }));
  await page.goto("/portfolio/" + cid);
  await page.getByText("Дополнительные действия", { exact: true }).click();
  await page.getByText("Пожаловаться", { exact: true }).click();
  const text = page.getByLabel("Описание (по желанию)", { exact: true });
  await text.fill("В этом кейсе опубликованы мои материалы без согласия.");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(text).toBeVisible();
  await expect(text).toHaveValue("В этом кейсе опубликованы мои материалы без согласия.");
  await page.evaluate(() => {
    history.pushState({}, "", "/portfolio/20000000-0000-4000-8000-000000000002");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect.poll(() => reads).toBe(3);
  await page.getByText("Дополнительные действия", { exact: true }).click();
  await page.getByText("Пожаловаться", { exact: true }).click();
  await expect(text).toHaveValue("");
  await text.fill("Личный текст первого аккаунта");
  account = "2";
  await page.evaluate(() => {
    location.hash = "tgWebAppData=second-account";
  });
  await expect.poll(() => reads).toBe(4);
  await page.getByText("Дополнительные действия", { exact: true }).click();
  await page.getByText("Пожаловаться", { exact: true }).click();
  await expect(text).toHaveValue("");
  visible = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert")).toContainText("Кейс недоступен.");
  await expect(text).toHaveCount(0);
  await expect(page.getByText("Дополнительные действия", { exact: true })).toHaveCount(0);
});

const requestRow = (id: string) => ({
  id,
  kind: "report",
  target_kind: "offer",
  target: "source",
  status: "awaiting_information",
  category: "pay",
  scope: "",
  revision: 1,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  messages: [],
  history: [],
});

test("clarification survives refresh, but never follows another request or account", async ({
  page,
}) => {
  let reads = 0;
  let account = "1";
  let writes = 0;
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account } }),
  );
  await page.route("**/api/v1/trust/requests/*", (r) => {
    if (r.request().method() !== "GET") writes++;
    reads++;
    return r.fulfill({ json: requestRow(r.request().url().split("/").at(-1) ?? "") });
  });
  const first = "10000000-0000-4000-8000-000000000001";
  const second = "10000000-0000-4000-8000-000000000002";
  await page.goto("/trust/requests/" + first);
  const text = page.getByLabel("Уточнение", { exact: true });
  await text.fill("Пояснение по первому обращению");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(text).toHaveValue("Пояснение по первому обращению");
  await page.evaluate((id) => {
    history.pushState({}, "", "/trust/requests/" + id);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, second);
  await expect(text).toHaveValue("");
  await text.fill("Личные сведения первого аккаунта");
  account = "2";
  await page.evaluate(() => {
    location.hash = "tgWebAppData=second-account";
  });
  await expect.poll(() => reads).toBe(4);
  await expect(text).toHaveValue("");
  expect(writes).toBe(0);
});

test("appeal survives refresh and is hidden when its restriction is no longer available", async ({
  page,
}) => {
  let reads = 0;
  let visible = true;
  let writes = 0;
  await page.route("**/trust/me", (r) => {
    reads++;
    return r.fulfill({
      json: {
        role: "member",
        limits: visible
          ? [
              {
                id: "limit-1",
                kind: "publication",
                target_kind: "account",
                target: null,
                reason: "Нарушение условий публикации",
                starts_at: "2026-01-01",
                ends_at: null,
                cancelled_at: null,
              },
            ]
          : [],
      },
    });
  });
  await page.route("**/trust/requests?*", (r) =>
    r.fulfill({ json: { items: [], more: false, page: 1 } }),
  );
  await page.route("**/trust/rules", (r) =>
    r.fulfill({ json: { version: 3, body: "Правила", acknowledged: true } }),
  );
  await page.route("**/trust/limits/*/appeal", (r) => {
    writes++;
    return r.fulfill({ json: { id: "appeal-1" } });
  });
  await page.goto("/trust");
  await page.getByRole("button", { name: "Обжаловать", exact: true }).click();
  const text = page.getByLabel("Основание пересмотра", { exact: true });
  await text.fill("Материалы принадлежат нашей команде");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(text).toHaveValue("Материалы принадлежат нашей команде");
  visible = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("Действующих ограничений нет.")).toBeVisible();
  await expect(text).toHaveCount(0);
  expect(writes).toBe(0);
});

test("verification draft survives refresh and is cleared when selecting another team", async ({
  page,
}) => {
  let current = "30000000-0000-4000-8000-000000000001";
  const other = "30000000-0000-4000-8000-000000000002";
  let reads = 0;
  let writes = 0;
  const workspace = () => ({
    teams: [current, other]
      .filter((id, i, all) => all.indexOf(id) === i)
      .map((id) => ({
        id,
        name: id === other ? "Вторая команда" : "Первая команда",
        kind: "organization",
        status: "published",
        revision: 1,
        has_logo: false,
        brief: "",
      })),
    active_id: current,
  });
  await page.route("**/me/teams", (r) => r.fulfill({ json: workspace() }));
  await page.route("**/me/teams/*/active", (r) => {
    current = other;
    return r.fulfill({ json: workspace() });
  });
  await page.route("**/trust/teams/*", (r) => {
    reads++;
    return r.fulfill({
      json: {
        own: true,
        limits: [],
        verification: { status: "unverified" },
        metrics: {
          sufficient: false,
          received: 0,
          finished: 0,
          cooperations: 0,
          response_pct: null,
          timely_pct: null,
          median_hours: null,
        },
      },
    });
  });
  await page.route("**/trust/teams/*/verification", (r) => {
    writes++;
    return r.fulfill({ json: { id: "verification-1" } });
  });
  await page.goto("/hire/team");
  await page.getByText("Подтвердить сведения", { exact: true }).click();
  const text = page.getByLabel("Подтверждающие сведения", { exact: true });
  await text.fill("Контакт и сайт первой команды");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect(text).toBeVisible();
  await expect(text).toHaveValue("Контакт и сайт первой команды");
  await page.getByLabel("Активная команда", { exact: true }).selectOption(other);
  await page.getByText("Подтвердить сведения", { exact: true }).click();
  await expect(text).toHaveValue("");
  expect(writes).toBe(0);
});
