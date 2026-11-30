import { expect, type Page, test } from "@playwright/test";

async function sdk(page: Page, initData = "welcome-fixture") {
  await page.route("https://telegram.org/js/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(initData)},platform:"ios",colorScheme:"light",
      isVersionAtLeast(){return true},ready(){},expand(){},setHeaderColor(){},setBottomBarColor(){},setBackgroundColor(){},
      onEvent(e,fn){window.addEventListener(e,fn)},offEvent(e,fn){window.removeEventListener(e,fn)}}};`,
    }),
  );
}

test("fresh launch waits for confirmation, retains deep link and verifies again on reopen", async ({
  page,
}) => {
  await sdk(page);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route("**/api/v1/auth/telegram", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ init_data: "welcome-fixture" });
    requests++;
    if (requests === 1) await gate;
    await route.fulfill(requests === 2 ? { status: 401 } : { json: { verified: true } });
  });
  let profileReads = 0;
  await page.route("**/api/v1/me/profile", async (route) => {
    profileReads++;
    await route.fulfill({
      json: {
        profile: null,
        suggested_name: "",
        limits: { name: 80, headline: 140, city: 100, about: 2000, skills: 20, skill: 40 },
      },
    });
  });
  await page.goto("/hire/my/profile");
  const proceed = page.getByRole("button", { name: "Продолжить" });
  await expect(proceed).toBeDisabled();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  expect(profileReads).toBe(0);
  release();
  await expect(proceed).toBeEnabled();
  await proceed.click();
  await expect(page.getByRole("button", { name: "Создать профиль" })).toBeVisible();
  await expect(page).toHaveURL(/\/hire\/my\/profile$/);
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Срок входа");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  expect(profileReads).toBe(1);
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByRole("button", { name: "Создать профиль" })).toBeVisible();
  expect(requests).toBe(3);
});

test("a false verification and a missing Telegram payload never open protected routes", async ({
  page,
}) => {
  await sdk(page);
  await page.route("**/api/v1/auth/telegram", (route) =>
    route.fulfill({ json: { verified: false } }),
  );
  await page.goto("/work/profile");
  await expect(page.getByRole("alert")).toContainText("Не удалось подтвердить");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await sdk(page, "");
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("в личном чате");
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("release build refuses unsigned browser access even with saved welcome flags", async ({
  page,
}) => {
  await page.route("https://telegram.org/js/**", (r) => r.fulfill({ body: "" }));
  await page.addInitScript(() => {
    localStorage.setItem("vnyatno.welcome.preview.v1", "1");
    localStorage.setItem("vnyatno.welcome.telegram.v1", "1");
  });
  await page.goto("http://127.0.0.1:4174/work/profile");
  await expect(page.getByRole("alert")).toContainText("в личном чате");
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("static composition fits compact, phone and desktop with one primary action", async ({
  page,
}, info) => {
  await page.route("https://telegram.org/js/**", (r) => r.fulfill({ body: "" }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".welcome-koi img").evaluate((el) => (el as HTMLImageElement).decode());
  for (const [width, height] of [
    [320, 440],
    [390, 844],
    [844, 390],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole("heading", { name: "Работа на понятных условиях." }),
    ).toBeInViewport();
    const button = page.getByRole("button", { name: "Продолжить" });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.locator(".welcome-koi")).not.toHaveAttribute("data-swimming", "");
    if (width === 390 || width === 1440)
      await page.screenshot({ path: info.outputPath(`welcome-${width}.png`) });
  }
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page.getByRole("navigation")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation")).toBeVisible();
});

test("animation pauses on Telegram inactivity, respects motion changes and releases canvas", async ({
  page,
}) => {
  await sdk(page);
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: { verified: true } }));
  await page.goto("/");
  const stage = page.locator(".welcome-koi");
  await expect(stage).toHaveAttribute("data-swimming", "");
  const canvas = await page.$("canvas");
  if (!canvas) throw Error("Missing swim canvas");
  const frame = () => canvas.evaluate((el) => el.toDataURL());
  const first = await frame();
  await expect.poll(async () => (await frame()) !== first).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("deactivated")));
  const paused = await frame();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(await frame()).toBe(paused);
  await page.evaluate(() => window.dispatchEvent(new Event("activated")));
  await expect.poll(async () => (await frame()) !== paused).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hidden = await frame();
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 90)));
  expect(await frame()).toBe(hidden);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await frame()) !== hidden).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(stage).not.toHaveAttribute("data-swimming", "");
  await expect(page.locator(".welcome-koi img")).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(stage).toHaveAttribute("data-swimming", "");
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page.getByRole("navigation")).toBeVisible();
  expect(await canvas.evaluate((el) => [el.isConnected, el.width, el.height])).toEqual([
    false,
    0,
    0,
  ]);
});

test("capture the swimming koi on a phone", async ({ browser, browserName }, info) => {
  test.skip(browserName !== "chromium", "Single reference recording");
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    recordVideo: { dir: info.outputPath("recording"), size: { width: 390, height: 844 } },
  });
  try {
    const page = await context.newPage();
    await page.route("https://telegram.org/js/**", (r) => r.fulfill({ body: "" }));
    await page.goto("http://127.0.0.1:4173/");
    await expect(page.locator(".welcome-koi")).toHaveAttribute("data-swimming", "");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("welcome-swimming.png") });
    await page.waitForTimeout(6000); // The deliverable is six seconds of continuous movement.
    const video = page.video();
    await page.close();
    await video?.saveAs(info.outputPath("welcome-swim.webm"));
  } finally {
    await context.close();
  }
});

test("static fallback and continue work when canvas and local storage are unavailable", async ({
  page,
}) => {
  await page.route("https://telegram.org/js/**", (r) => r.fulfill({ body: "" }));
  await page.addInitScript(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { value: () => null });
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await page.goto("/work/my");
  const image = page.locator(".welcome-koi img");
  await image.evaluate((el) => (el as HTMLImageElement).decode());
  await expect(image).toBeVisible();
  await expect(page.locator(".welcome-koi")).not.toHaveAttribute("data-swimming", "");
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page.getByRole("navigation")).toBeVisible();
});

test("Telegram compact viewport keeps the error and retry action inside safe areas", async ({
  page,
}) => {
  await sdk(page);
  await page.addInitScript(() => {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        const root = document.documentElement;
        root.style.setProperty("--tg-viewport-stable-height", "440px");
        root.style.setProperty("--tg-safe-area-inset-top", "22px");
        root.style.setProperty("--tg-content-safe-area-inset-top", "12px");
        root.style.setProperty("--tg-safe-area-inset-bottom", "24px");
      },
      { once: true },
    );
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ status: 503 }));
  await page.goto("/");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  const action = await page.getByRole("button", { name: "Повторить" }).boundingBox();
  const brand = await page.getByText("внятно.", { exact: true }).boundingBox();
  expect(brand?.y).toBeGreaterThanOrEqual(34);
  expect((action?.y ?? Infinity) + (action?.height ?? Infinity)).toBeLessThanOrEqual(416);
  await expect(page.locator(".welcome")).toHaveCSS("height", "440px");
});
