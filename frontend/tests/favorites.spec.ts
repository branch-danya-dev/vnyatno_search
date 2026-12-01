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
test("visible offer buttons share one state request and roll back a failed concurrent toggle", async ({
  page,
}) => {
  const offers = [1, 2, 3].map((n) => ({
    id: "00000000-0000-4000-8000-00000000000" + n,
    kind: "job",
    team_name: "Студия",
    title: "Вакансия " + n,
    published_at: "2026-01-01",
    brief: "",
    employment: "",
    work_format: "",
    salary: null,
    payments: [],
    step_count: 0,
    assignment: { kind: "none" },
  }));
  await page.route("**/discovery/sources", (r) => r.fulfill({ json: { offers: [], resumes: [] } }));
  await page.route("**/discovery/offers?*", (r) =>
    r.fulfill({ json: { items: offers, total: 3, size: 16, page: 1 } }),
  );
  const batches: number[] = [];
  await page.route("**/favorites/work/states", (r) => {
    const { targets } = r.request().postDataJSON();
    batches.push(targets.length);
    return r.fulfill({
      json: { items: targets.map((t: { id: string; kind: string }) => ({ ...t, saved: false })) },
    });
  });
  let writes = 0,
    release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/favorites/work/offer/*", async (r) => {
    writes++;
    if (writes === 1) {
      await gate;
      await r.fulfill({ status: 503, json: { error: { message: "Связь прервана." } } });
    } else await r.fulfill({ json: { saved: true } });
  });
  await page.goto("/work/feed");
  const card = page.locator(".saved-card").first(),
    mark = card.locator(".favorite-mark");
  await expect(mark).toBeEnabled();
  expect(batches).toEqual([3]);
  await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await expect(mark).toBeDisabled();
  await mark.evaluate((el) => (el as HTMLButtonElement).click());
  expect(writes).toBe(1);
  release();
  await expect(card.getByRole("alert")).toContainText("Связь прервана");
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  await mark.click();
  await expect(mark).toBeEnabled();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  expect(writes).toBe(2);
});
test("saved list handles load, retry, private removal and independent filter contexts", async ({
  page,
}) => {
  let failed = true,
    removed = false,
    release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/favorites/work?*", async (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (failed) {
      failed = false;
      await gate;
      return r.fulfill({
        status: 503,
        json: { error: { message: "Избранное временно недоступно." } },
      });
    }
    const items =
      removed || q.get("q") || q.get("category") !== "all"
        ? []
        : [{ kind: "offer", id: "private-entry", saved_at: "2026-01-01", item: null }];
    return r.fulfill({ json: { items, total: items.length, size: 16, page: 1 } });
  });
  await page.route("**/favorites/work/entries/private-entry", (r) => {
    removed = true;
    return r.fulfill({ status: 204 });
  });
  await page.route("**/favorites/hire?*", (r) =>
    r.fulfill({ json: { items: [], total: 0, size: 16, page: 1 } }),
  );
  await page.goto("/work/saved");
  await expect(page.getByText("Загрузка избранного…")).toBeVisible();
  release();
  await expect(page.getByRole("alert")).toContainText("временно недоступно");
  await page.getByRole("button", { name: "Повторить" }).click();
  const row = page.locator(".favorites .record-card");
  await expect(row).toContainText("Материал больше недоступен.");
  await expect(row.locator("a,img,video")).toHaveCount(0);
  await row.getByRole("button", { name: "Убрать из избранного" }).click();
  await expect(page.getByRole("link", { name: "К предложениям" })).toBeVisible();
  await page.getByRole("button", { name: "Проекты", exact: true }).click();
  await page.getByLabel("Поиск в избранном").fill("Сервис");
  await page.getByLabel("Сортировка").selectOption("old");
  await expect(page.getByText("По этим условиям ничего не найдено.")).toBeVisible();
  await page.goto("/hire/saved");
  await expect(page.getByRole("link", { name: "К специалистам" })).toBeVisible();
  await expect(page.getByLabel("Поиск в избранном")).toHaveValue("");
  await page.goto("/work/saved");
  await expect(page.getByRole("button", { name: "Проекты", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByLabel("Поиск в избранном")).toHaveValue("Сервис");
  await expect(page.getByLabel("Сортировка")).toHaveValue("old");
});

test("page navigation loads one server page and a different signed account starts with a clean list", async ({
  page,
}) => {
  let account = "1",
    release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/auth/telegram", (r) =>
    r.fulfill({ json: { ...loginFixture, account_id: account, access_token: account.repeat(43) } }),
  );
  const pageNumbers: number[] = [];
  await page.route("**/favorites/work?*", async (r) => {
    const current = Number(new URL(r.request().url()).searchParams.get("page"));
    pageNumbers.push(current);
    const first = r.request().headers().authorization === "Bearer " + "1".repeat(43);
    if (current === 2) await gate;
    const total = first ? 17 : 0,
      count = first ? (current === 1 ? 16 : 1) : 0;
    return r.fulfill({
      json: {
        items: Array.from({ length: count }, (_, i) => ({
          id: current + "-" + i,
          kind: "offer",
          saved_at: "2026-01-01",
          item: null,
        })),
        total,
        page: current,
        size: 16,
      },
    });
  });
  await page.goto("/work/saved");
  await expect(page.locator(".favorites .record-card")).toHaveCount(16);
  await page.getByRole("button", { name: "Следующая" }).click();
  await expect(page.getByText("Загрузка страницы…")).toBeVisible();
  release();
  await expect(page.locator(".favorites .record-card")).toHaveCount(1);
  expect(pageNumbers).toEqual([1, 2]);
  account = "2";
  await page.reload();
  await expect(page.getByRole("link", { name: "К предложениям" })).toBeVisible();
  await expect(page.locator(".favorites .record-card")).toHaveCount(0);
});

test("offer expiry refresh follows server time even when device dates differ", async ({ page }) => {
  const asOf = "2024-01-01T10:00:00.000Z";
  let reads = 0;
  await page.route("**/favorites/work?*", (r) => {
    reads++;
    const item =
      reads === 1
        ? {
            id: "offer",
            kind: "job",
            team_name: "Студия",
            title: "Срочная вакансия",
            salary: null,
            payments: [],
            assignment: { kind: "none" },
            brief: "",
            step_count: 0,
            expires_at: "2024-01-01T10:00:01.000Z",
            published_at: asOf,
            can_apply: true,
          }
        : null;
    return r.fulfill({
      json: {
        as_of: asOf,
        page: 1,
        size: 16,
        total: 1,
        items: [{ id: "entry", kind: "offer", saved_at: asOf, item }],
      },
    });
  });
  await page.goto("/work/saved");
  await expect(page.getByRole("heading", { name: "Срочная вакансия" })).toBeVisible();
  await expect(page.getByText("Материал больше недоступен.")).toBeVisible();
  expect(reads).toBe(2);
  await expect(page.locator(".favorites .record-card a")).toHaveCount(0);
});

test("another tab's change is rechecked after an in-flight bookmark completes", async ({
  page,
}) => {
  const id = "00000000-0000-4000-8000-000000000001";
  await page.route("**/discovery/sources", (r) => r.fulfill({ json: { offers: [], resumes: [] } }));
  await page.route("**/discovery/offers?*", (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id,
            kind: "job",
            team_name: "Студия",
            title: "Вакансия",
            published_at: "2026-01-01",
            brief: "",
            employment: "",
            work_format: "",
            salary: null,
            payments: [],
            step_count: 0,
            assignment: { kind: "none" },
          },
        ],
        total: 1,
        size: 16,
        page: 1,
      },
    }),
  );
  let saved = false,
    writes = 0,
    release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/favorites/work/states", (r) => {
    const { targets } = r.request().postDataJSON();
    return r.fulfill({
      json: { items: targets.map((t: { id: string; kind: string }) => ({ ...t, saved })) },
    });
  });
  await page.route("**/favorites/work/offer/*", async (r) => {
    writes++;
    saved = true;
    await pending;
    await r.fulfill({ json: { saved: true } });
  });
  await page.goto("/work/feed");
  const mark = page.locator(".favorite-mark");
  await expect(mark).toBeEnabled();
  await mark.click();
  await expect.poll(() => writes).toBe(1);
  await expect(mark).toBeDisabled();
  // The PUT is committed, but its response is delayed. Another tab removes the entry.
  saved = false;
  await page.evaluate(async (account) => {
    await new Promise<void>((resolve) => {
      const name = "vnyatno:favorites:" + account;
      const observer = new BroadcastChannel(name);
      const sender = new BroadcastChannel(name);
      observer.onmessage = () => {
        observer.close();
        sender.close();
        resolve();
      };
      sender.postMessage("work");
    });
  }, loginFixture.account_id);
  release();
  await expect(mark).toBeEnabled();
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  expect(writes).toBe(1);
});
