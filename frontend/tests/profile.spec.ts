import { expect, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";
import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });

test("current launch beats the restored SDK payload and navigation never reauthenticates", async ({
  page,
}) => {
  let logins = 0,
    privateReads = 0,
    saves = 0;
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:"old",platform:"android",ready(){},expand(){},
      isVersionAtLeast(){return false},onEvent(){},offEvent(){}}}`,
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => {
    expect(r.request().postDataJSON()).toEqual({ init_data: "current" });
    logins++;
    return r.fulfill({ json: loginFixture });
  });
  await page.route("**/api/v1/me/profile", (r) => {
    privateReads++;
    return r.fulfill({ status: 500 });
  });
  await page.route("**/api/v1/me", (r) => {
    expect(r.request().method()).toBe("PATCH");
    expect(r.request().headers().authorization).toBe("Bearer " + loginFixture.access_token);
    expect(r.request().postDataJSON()).toEqual({ display_name: "Ира" });
    saves++;
    return r.fulfill({ json: { display_name: "Ира" } });
  });
  await page.goto("/work/profile#tgWebAppData=current");
  await expect(page.getByRole("button", { name: "Настройки аккаунта" })).toBeVisible();
  await expect(page.locator("main img,.account img")).toHaveCount(0);
  await page.getByRole("button", { name: "Настройки аккаунта" }).click();
  await page.getByRole("button", { name: "Изменить имя" }).click();
  await page.getByLabel("Отображаемое имя").fill("Ира");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Ира", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Лента" }).click();
  await page.getByRole("button", { name: "Ищу специалистов" }).click();
  await page.getByRole("link", { name: "Открыть личный профиль" }).click();
  await page.getByRole("button", { name: "Настройки аккаунта" }).click();
  await expect(page.getByText("Ира", { exact: true })).toBeVisible();
  expect([logins, privateReads, saves]).toEqual([1, 0, 1]);
});

test("first request reads the SDK after ready, then an expired edit returns to welcome", async ({
  page,
}) => {
  let auth = 0;
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:"stale",platform:"ios",ready(){this.initData="fresh"},expand(){},
      isVersionAtLeast(){return false},onEvent(){},offEvent(){}}}`,
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => {
    expect(r.request().postDataJSON()).toEqual({ init_data: "fresh" });
    auth++;
    return r.fulfill({ json: loginFixture });
  });
  await page.route("**/api/v1/me", (r) => r.fulfill({ status: 401 }));
  await page.goto("/work/profile");
  await page.getByRole("button", { name: "Настройки аккаунта" }).click();
  await page.getByRole("button", { name: "Изменить имя" }).click();
  await page.getByLabel("Отображаемое имя").fill("Новое");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("alert")).toContainText("Сессия истекла");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  expect(auth).toBe(1);
});
