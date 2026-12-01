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
