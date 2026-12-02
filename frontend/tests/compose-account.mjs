// Production frontend → nginx → FastAPI → PostgreSQL. Only the Telegram host is simulated.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { exerciseAggregation } from "./aggregation-flow.mjs";
import { exerciseDiscovery } from "./discovery-flow.mjs";
import { exerciseFavorites, verifyFavorites } from "./favorites-flow.mjs";
import { exerciseInteractions, verifyHistory } from "./interaction-flow.mjs";
import { exerciseOffers } from "./offer-flow.mjs";
import { exercisePortfolio, verifyPortfolio } from "./portfolio-flow.mjs";
import { exerciseRecommendations } from "./recommendation-flow.mjs";
import { exerciseResume } from "./resume-flow.mjs";
import { exerciseTeams } from "./team-flow.mjs";
import { exerciseTrust, verifyTrust } from "./trust-flow.mjs";

assert.equal(process.env.CI, "true");
const origin = "http://127.0.0.1:8080";
const key = createHmac("sha256", "WebAppData").update(process.env.BOT_TOKEN).digest();
function signed(index, age, uid = 8822) {
  const fields = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000) - age),
    query_id: String(index),
    user: JSON.stringify({
      id: uid,
      first_name: "Участник",
      last_name: "Лишнее",
      photo_url: "https://unused.example/photo",
      username: "unused",
    }),
  });
  const check = [...fields].map(([k, v]) => `${k}=${v}`).join("\n");
  fields.set("hash", createHmac("sha256", key).update(check).digest("hex"));
  return fields.toString();
}
assert.equal((await fetch(`${origin}/api/v1/me`)).status, 401);
if (process.argv.includes("--verify-m7")) {
  await verifyHistory(origin, signed(30, 0, 8823), signed(31, 0));
  await verifyPortfolio(origin, signed(32, 0, 8823), signed(33, 0));
  await verifyFavorites(origin, signed(34, 0, 8823), signed(35, 0));
  await verifyTrust(origin, signed(43, 0, 8823), signed(44, 0), signed(45, 0, 8824));
  process.exit(0);
}
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const stale = signed(-1, 86401);
  await context.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(stale)},platform:"android",colorScheme:"light",
      ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}};`,
    }),
  );
  for (let i = 0; i < 10; i++) {
    const page = await context.newPage();
    const launch = signed(i, i % 2 ? -1 : 0);
    let posts = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/auth/telegram")) {
        posts++;
        assert.equal(req.postDataJSON().init_data, launch);
      }
      assert.ok(!req.url().includes("unused.example"));
    });
    await page.goto(`${origin}/work/profile#${new URLSearchParams({ tgWebAppData: launch })}`);
    if (!i) await page.getByRole("button", { name: "Продолжить" }).click();
    await page.getByText("Участник", { exact: true }).waitFor();
    assert.equal(posts, 1);
    if (!i) {
      await mkdir("test-results", { recursive: true });
      await page.screenshot({ path: "test-results/account.png" });
    }
    await page.close();
  }
  const editor = await context.newPage();
  const fresh = signed(11, 0);
  await editor.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(fresh)},platform:"android",colorScheme:"light",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}`,
    }),
  );
  await editor.goto(origin + "/work/profile");
  await exerciseResume(editor, "test-results/m3", 8822);
  await editor.getByRole("link", { name: "Редактировать", exact: true }).click();
  await editor.getByRole("button", { name: "Имя и специализация" }).click();
  const file = {
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
      "base64",
    ),
  };
  await editor.getByLabel("Загрузить фотографию", { exact: true }).setInputFiles(file);
  await editor.getByRole("img", { name: "Фотография для резюме" }).waitFor();
  await editor.getByLabel("Заменить фотографию", { exact: true }).setInputFiles(file);
  await editor.getByRole("button", { name: "Удалить фотографию" }).click();
  await editor.getByText("Фотография удалена.").waitFor();
  await editor.goto(origin + "/hire/team");
  const otherContext = await browser.newContext();
  const viewer = await otherContext.newPage();
  const other = signed(13, 0, 8823);
  await viewer.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(other)},platform:"android",colorScheme:"light",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}`,
    }),
  );
  let firstVisit = true;
  await exerciseTeams(editor, "test-results/m4", async (url, visible) => {
    await viewer.goto(url);
    if (firstVisit) {
      await viewer.getByRole("button", { name: "Продолжить" }).click();
      firstVisit = false;
    }
    if (visible) {
      await viewer.getByRole("heading", { name: "Студия Точка", exact: true }).waitFor();
      assert.equal(await viewer.getByRole("link", { name: "Редактировать" }).count(), 0);
    } else await viewer.getByRole("alert").filter({ hasText: "Команда недоступна" }).waitFor();
  });
  await exerciseOffers(editor, viewer, "test-results/m5");
  await exerciseDiscovery(viewer, editor, origin, signed(14, 0), "test-results/m6");
  await exerciseInteractions(viewer, editor, origin, signed(15, 0, 8823));
  await exercisePortfolio(viewer, editor, origin, signed(16, 0, 8823), signed(17, 0));
  await exerciseFavorites(viewer, editor, origin, signed(18, 0, 8823), signed(19, 0));
  if (process.env.UI04_BASE_URL) {
    const { captureCatalogs } = await import("./ui04-review.mjs");
    await captureCatalogs(browser, origin, process.env.UI04_BASE_URL, signed(77, 0, 8826));
  }
  await exerciseTrust(
    browser,
    viewer,
    editor,
    origin,
    signed(39, 0, 8823),
    signed(40, 0),
    signed(41, 0, 8824),
    signed(42, 0, 8825),
  );
  await exerciseAggregation(
    browser,
    viewer,
    origin,
    signed(60, 0, 8823),
    signed(61, 0, 8825),
    signed(62, 0, 8824),
  );
  await exerciseRecommendations(viewer, editor, origin, signed(65, 0, 8823), signed(66, 0));
  await otherContext.close();
  await editor.close();
  console.log(
    "10/10 fresh WebViews: exactly one POST and successful protected account per opening",
  );
} finally {
  await browser.close();
}
