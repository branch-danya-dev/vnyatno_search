import { expect, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";
import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor });
test("case editor keeps local changes on conflict and previews author text literally", async ({
  page,
}) => {
  const cid = "10000000-0000-4000-8000-000000000001";
  const data = {
    title: "Исследование",
    summary: "Разбор процесса",
    role: "Автор",
    author: "Ирина",
    direction: "Аналитика",
    period: "",
    skills: ["SQL"],
    work_state: "ongoing",
    cover: null,
    blocks: [
      {
        id: "20000000-0000-4000-8000-000000000001",
        kind: "text",
        text: "<em>Результат автора</em>",
      },
      { id: "20000000-0000-4000-8000-000000000002", kind: "link", url: "", caption: "Документ" },
    ],
  };
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: 'window.Telegram={WebApp:{initData:"fixture",platform:"android",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}',
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: loginFixture }));
  await page.route("**/api/v1/me/portfolio/cases/" + cid + "*", (r) =>
    r.request().method() === "PUT"
      ? r.fulfill({ status: 409, json: { error: { message: "Данные изменились." } } })
      : r.fulfill({
          json: {
            id: cid,
            status: "draft",
            revision: 1,
            data,
            assets: [],
            resumes: [],
            updated_at: "2026-01-01",
            published_at: null,
            own: true,
          },
        }),
  );
  await page.goto("/portfolio/" + cid + "/edit?section=1");
  await page.getByLabel("Название кейса", { exact: true }).fill("Местные изменения");
  await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Данные изменились");
  await expect(page.getByLabel("Название кейса", { exact: true })).toHaveValue("Местные изменения");
  await page.getByRole("button", { name: "К разделам" }).click();
  await page.getByRole("button", { name: "Материалы", exact: true }).click();
  await page.getByLabel("Внешняя ссылка", { exact: true }).fill("file:///example");
  await page.getByRole("button", { name: "К разделам" }).click();
  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  await expect(page.getByText("<em>Результат автора</em>", { exact: true })).toBeVisible();
  await expect(page.locator("article.portfolio-case em")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Документ", exact: true })).toHaveCount(0);
});

test("Telegram Back closes a case image before leaving its page", async ({ page }) => {
  const cid = "10000000-0000-4000-8000-000000000001";
  const aid = "20000000-0000-4000-8000-000000000001";
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `
        const listeners = new Set();
        window.Telegram = { WebApp: {
          initData: "fixture", platform: "ios", ready() {}, expand() {},
          isVersionAtLeast() { return true }, onEvent() {}, offEvent() {},
          setBackgroundColor() {}, setHeaderColor() {}, setBottomBarColor() {},
          BackButton: { show() {}, hide() {}, onClick(fn) { listeners.add(fn) }, offClick(fn) { listeners.delete(fn) } }
        }};
        window.addEventListener("test-telegram-back", () => [...listeners].forEach(fn => fn()));
      `,
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: loginFixture }));
  await page.route("**/api/v1/portfolio/cases/" + cid, (r) =>
    r.fulfill({
      json: {
        id: cid,
        data: {
          title: "Иллюстрация",
          author: "Ирина",
          direction: "Дизайн",
          summary: "Работа",
          role: "Автор",
          period: "",
          skills: [],
          work_state: "ongoing",
          cover: aid,
          blocks: [],
        },
        resumes: [],
        own: false,
      },
    }),
  );
  await page.route("**/api/v1/portfolio/cases/*/media/**", (r) =>
    r.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        "base64",
      ),
    }),
  );
  await page.goto("/portfolio/" + cid);
  await page.getByRole("button", { name: "Открыть изображение · Обложка кейса" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("test-telegram-back")));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp("/portfolio/" + cid + "$"));
  await page.evaluate(() => window.dispatchEvent(new Event("test-telegram-back")));
  await expect(page).toHaveURL(/\/work\/portfolio$/);
});
