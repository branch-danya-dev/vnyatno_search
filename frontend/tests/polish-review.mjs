import assert from "node:assert/strict";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";

const origin = process.env.REVIEW_ORIGIN || "http://127.0.0.1:8091";
const out = resolve("test-results/ui-fix-02");
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const errors = [],
  measurements = [];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function start(p, person, theme) {
  await p.goto(origin + "/review/");
  await p.getByLabel("Аккаунт").selectOption(String(person));
  await p.getByLabel("Оформление").selectOption(theme);
  await p.getByRole("button", { name: "Открыть приложение" }).click();
  await expect(p.locator(".header-inner")).toBeVisible();
  await expect(p.locator("html")).toHaveAttribute("data-telegram-theme", theme);
}
async function shot(p, name) {
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: resolve(out, name + ".png"), animations: "disabled" });
}
function btn(p, name) {
  return p.getByRole("button", { name, exact: true });
}
async function gesture(cdp, x, y, dx, dy, onMove) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let n = 1; n <= 12; n++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + (dx * n) / 12, y: y + (dy * n) / 12 }],
    });
    await pause(22);
    if (n === 8 && onMove) await onMove();
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await pause(340);
}
async function checkHeader(p, width, mode) {
  const geom = await p.locator(".header-inner").evaluate((el) => {
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    };
    const modes = el.querySelector(".modes"),
      save = el.querySelector('[aria-label="Сохранённое"]');
    return {
      modes: rect(modes),
      save: rect(save),
      page: document.documentElement.scrollWidth,
      fits: [...modes.querySelectorAll("button")].every((b) => b.scrollWidth <= b.clientWidth + 1),
      icons: [...el.querySelectorAll(".header-icon")].map(rect),
    };
  });
  assert.equal(geom.page, width);
  assert.ok(geom.fits, JSON.stringify({ width, mode, geom }));
  assert.ok(geom.icons.every(([, , w, h]) => w >= 44 && h >= 44));
  if (width >= 360)
    assert.ok(Math.abs(geom.modes[1] + geom.modes[3] / 2 - (geom.save[1] + geom.save[3] / 2)) <= 1);
  else assert.ok(geom.save[1] + geom.save[3] <= geom.modes[1] + 1);
  measurements.push({ width, mode, ...geom });
  return [geom.modes, geom.save];
}
async function profile(p, ctx, theme) {
  await start(p, 1, theme);
  const surface = p.getByRole("region", { name: "Карточки резюме" });
  const active = surface.locator('.pc-slide[aria-hidden="false"]');
  await expect(active.locator("h2")).toBeVisible();
  const cdp = await ctx.newCDPSession(p);
  const box = await surface.boundingBox(),
    x = box.x + box.width * 0.72,
    y = box.y + Math.min(96, box.height * 0.35);
  const old = await active.locator("h2").innerText();
  await gesture(cdp, x, y, -20, 1);
  assert.equal(await active.locator("h2").innerText(), old);
  await gesture(cdp, x, y, -box.width * 0.56, 1, async () => {
    assert.ok(
      (await active.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41)) < -20,
    );
    const incoming = surface.locator('.pc-slide[aria-hidden="true"]').last();
    assert.ok((await incoming.boundingBox()).x < box.x + box.width - 10);
  });
  assert.notEqual(await active.locator("h2").innerText(), old);
  await surface.focus();
  await p.keyboard.press("ArrowLeft");
  await expect(active.locator("h2")).toHaveText(old);
  await btn(p, "Следующая карточка").click();
  await pause(260);
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + box.width * 0.22, y, { steps: 10 });
  await p.mouse.up();
  await expect(active.locator("h2")).toHaveText(old);
  await btn(p, "Ещё резюме").click();
  await expect(active.getByText("Ещё одно резюме", { exact: true })).toBeVisible();
  const insets = () =>
    active.evaluate((el) => {
      const pane = el.closest(".pc-workspace").getBoundingClientRect(),
        r = el.getBoundingClientRect();
      return [r.left - pane.left, pane.right - r.right];
    });
  await expect
    .poll(async () => {
      const [left, right] = await insets();
      return Math.abs(left - right) <= 1 && Math.min(left, right) >= 8;
    })
    .toBe(true);
  await shot(p, theme + "-additional-resume");
  await p.getByRole("button", { name: /^Кейсы/ }).click();
  const cases = p.getByRole("region", { name: "Карточки кейсов" });
  const work = cases.locator('.pc-slide[aria-hidden="false"] h2');
  await expect(work).toBeVisible();
  const title = await work.innerText();
  const cb = await cases.boundingBox();
  await gesture(cdp, cb.x + cb.width * 0.72, cb.y + 70, -cb.width * 0.52, 0);
  await expect(work).not.toHaveText(title);
  await shot(p, theme + "-case");
  await btn(p, "Назад в профиль").click();
  await p.setViewportSize({ width: 320, height: 460 });
  await p.getByRole("button", { name: /^Кейсы/ }).click();
  await expect(cases).toBeVisible();
  await p.setViewportSize({ width: 390, height: 844 });
}
async function vertical(p, ctx, path, selector, theme) {
  await p.goto(origin + path);
  const cards = p.locator(selector);
  await expect(cards.first()).toBeVisible();
  assert.ok((await cards.count()) > 1, path);
  const cdp = await ctx.newCDPSession(p);
  const firstInView = () =>
    cards.evaluateAll((rows) =>
      rows.findIndex((row) => row.getBoundingClientRect().bottom > window.innerHeight * 0.4),
    );
  const first = await firstInView();
  const scroll = p.locator(".scroll-area"),
    before = await scroll.evaluate((el) => el.scrollTop);
  await gesture(cdp, 200, 650, 2, -420);
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 60);
  await expect.poll(firstInView).toBeGreaterThan(first);
  assert.equal(new URL(p.url()).pathname, path.split("?")[0]);
  await shot(p, theme + "-scroll-" + path.split("/")[2].split("?")[0]);
}
async function profilePrimary(p, theme) {
  await start(p, 1, theme);
  await btn(p, "Ещё резюме").click();
  await btn(p, "Создать резюме").click();
  const next = btn(p, "Далее");
  await p.getByLabel("Имя", { exact: true }).fill("Семён");
  const draftId = new URL(p.url()).pathname.split("/").at(-2);
  await p.getByLabel("Фамилия", { exact: true }).fill("Речной");
  await p.getByLabel("Желаемая должность", { exact: true }).fill("Аналитик процессов");
  await next.scrollIntoViewIfNeeded();
  await expect(next).toBeEnabled();
  const paint = await next.evaluate((button) => {
    const style = getComputedStyle(button);
    const context = document.createElement("canvas").getContext("2d");
    function luminance(color) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const levels = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => a - b);
    const box = button.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      contrast: (levels[1] + 0.05) / (levels[0] + 0.05),
    };
  });
  assert.ok(paint.contrast >= 4.5, JSON.stringify(paint));
  console.log("Profile editor primary button", theme, paint);
  await shot(p, theme + "-profile-primary");
  await next.click();
  await expect(p.getByRole("heading", { name: "Опыт и навыки" })).toBeVisible();
  await p.getByRole("link", { name: "← Мои резюме" }).click();
  const draft = p.locator(".pc-home .pc-slide:not([inert]) [data-profile-resume]");
  await expect(draft).toHaveAttribute("data-profile-resume", draftId);
  await draft.getByRole("button", { name: "Управление резюме" }).click();
  p.once("dialog", (dialog) => dialog.accept());
  await btn(p, "Удалить").click();
  await expect(draft).not.toHaveAttribute("data-profile-resume", draftId);
}
try {
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({
      hasTouch: true,
      viewport: { width: 390, height: 844 },
      colorScheme: theme,
      recordVideo: { dir: out, size: { width: 390, height: 844 } },
    });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(String(e)));
    await profile(p, ctx, theme);
    await p.goto(origin + "/work/feed");
    for (const width of [320, 360, 390, 430]) {
      await p.setViewportSize({ width, height: 800 });
      await btn(p, "Ищу работу").click();
      const a = await checkHeader(p, width, "work");
      await btn(p, "Ищу специалистов").click();
      assert.deepEqual(await checkHeader(p, width, "hire"), a);
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await start(p, 0, theme);
    await p.goto(origin + "/work/feed");
    await btn(p, "Работа").click();
    await p.goto(origin + "/work/chats");
    const search = p.getByRole("searchbox", { name: "Поиск по чатам" });
    await search.click();
    assert.equal(await search.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
    await shot(p, theme + "-search");
    await p.keyboard.press("Tab");
    await p.keyboard.press("Shift+Tab");
    assert.equal(
      await search.evaluate((el) => getComputedStyle(el.closest("label")).outlineStyle),
      "solid",
    );
    await vertical(p, ctx, "/work/feed", ".vacancy-card", theme);
    await vertical(p, ctx, "/work/portfolio?tab=all", ".portfolio-card", theme);
    await start(p, 3, theme);
    await vertical(p, ctx, "/hire/specialists", ".record-card", theme);
    for (const path of [
      "work/feed",
      "work/portfolio",
      "work/profile",
      "work/chats",
      "work/saved",
      "hire/specialists",
      "hire/hiring",
      "hire/chats",
      "hire/team",
      "hire/saved",
    ]) {
      await p.goto(origin + "/" + path);
      await expect(p.locator(".header-inner")).toBeVisible();
      await checkHeader(p, 390, path);
    }
    await start(p, 0, theme);
    await p
      .locator(".pc-home .pc-slide:not([inert])")
      .getByRole("link", { name: "Редактировать", exact: true })
      .click();
    await p.getByRole("button", { name: /^Имя и специализация/ }).click();
    const file = p.locator('.file-upload input[type="file"]');
    await expect(file).toBeHidden();
    await expect(p.locator(".file-upload-trigger")).toBeVisible();
    await file.setInputFiles({
      name: "bad.png",
      mimeType: "image/png",
      buffer: Buffer.from("invalid image"),
    });
    await expect(p.locator(".file-upload")).toHaveAttribute("data-state", "error");
    await file.setInputFiles({
      name: "test.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        await p.evaluate(() => {
          const canvas = document.createElement("canvas");
          canvas.width = 80;
          canvas.height = 100;
          const g = canvas.getContext("2d");
          g.fillStyle = "#748b79";
          g.fillRect(0, 0, 80, 100);
          return canvas.toDataURL("image/png").split(",")[1];
        }),
        "base64",
      ),
    });
    await expect(p.locator(".file-upload")).toHaveAttribute("data-state", "done");
    await p.locator(".file-upload-trigger").scrollIntoViewIfNeeded();
    await shot(p, theme + "-upload");
    await btn(p, "Удалить фотографию").click();
    await expect(p.locator(".file-upload")).toHaveAttribute("data-state", "idle");
    await profilePrimary(p, theme);
    await ctx.close();
    await rename(await p.video().path(), resolve(out, theme + "-gestures.webm"));
  }
  assert.deepEqual(errors, []);
  const desktop = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  for (const theme of ["light", "dark"]) {
    await start(desktop, 2, theme);
    await expect(desktop.locator(".pc-home .pc-slide:not([inert])")).toContainText("Без опыта");
    await checkHeader(desktop, 1024, "work");
    await start(desktop, 4, theme);
    await checkHeader(desktop, 1024, "hire");
    await shot(desktop, theme + "-desktop-hiring");
  }
  await desktop.close();
  const wk = await webkit.launch();
  try {
    const p = await wk.newPage({
      viewport: { width: 360, height: 720 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    await start(p, 1, "dark");
    const card = p.locator('.pc-home .pc-slide[aria-hidden="false"]');
    await expect(card.locator("h2")).toBeVisible();
    const resume = card.locator("[data-profile-resume]");
    const old = await resume.getAttribute("data-profile-resume");
    assert.ok(old);
    await btn(p, "Следующая карточка").click();
    await expect(resume).not.toHaveAttribute("data-profile-resume", old);
    assert.ok(
      (await card.evaluate((el) => getComputedStyle(el).transitionDuration))
        .split(",")
        .every((t) => parseFloat(t) === 0),
    );
  } finally {
    await wk.close();
  }
  await writeFile(resolve(out, "geometry.json"), JSON.stringify(measurements, null, 2));
  console.log(
    "Populated app passed in Chromium and WebKit. Both modes and themes, four widths, horizontal touch/mouse/keyboard, vertical feeds, uploads.",
  );
} finally {
  await browser.close();
}
