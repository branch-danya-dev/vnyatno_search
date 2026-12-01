import { expect, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";
import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });

test("search survives a fast exit, retries within the session and stays with its account", async ({
  page,
}) => {
  let owner = "1";
  let logins = 0;
  let unavailable = false;
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: 'window.Telegram={WebApp:{initData:"fixture",platform:"android",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}',
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => {
    logins++;
    return r.fulfill({ json: { ...loginFixture, account_id: owner } });
  });
  await page.route("**/api/v1/discovery/sources", (r) =>
    r.fulfill({ json: { resumes: [], offers: [] } }),
  );
  await page.route("**/api/v1/discovery/offers?*", (r) =>
    unavailable
      ? r.fulfill({ status: 503, json: { error: { message: "Каталог временно недоступен." } } })
      : r.fulfill({ json: { items: [], total: 0, page: 1, size: 20 } }),
  );
  await page.goto("/work/feed");
  await expect(page.getByText("Опубликованных предложений пока нет.")).toBeVisible();
  await page.getByRole("button", { name: "Работа", exact: true }).click();
  const search = page.getByRole("searchbox");
  await search.fill("C++");
  await page.getByRole("link", { name: "Портфолио", exact: true }).click();
  unavailable = true;
  await page.getByRole("link", { name: "Лента", exact: true }).click();
  await expect(search).toHaveValue("C++");
  await expect(page.getByRole("alert")).toContainText("Каталог временно недоступен");
  unavailable = false;
  await page.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(page.getByText("По этим условиям ничего не найдено.")).toBeVisible();
  expect(logins).toBe(1);
  owner = "2";
  await page.reload();
  await expect(page.getByText("Опубликованных предложений пока нет.")).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("button", { name: "Для тебя", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
