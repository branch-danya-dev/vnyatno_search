import { expect, type Page, test } from "@playwright/test";
import { swimPose } from "../src/welcome/swim";
import { loginFixture } from "./loginFixture";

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
  let releaseReopen = () => {};
  const reopenGate = new Promise<void>((resolve) => {
    releaseReopen = resolve;
  });
  let requests = 0;
  await page.route("**/api/v1/auth/telegram", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ init_data: "welcome-fixture" });
    requests++;
    if (requests === 1) await gate;
    if (requests === 2) await reopenGate;
    await route.fulfill(requests === 2 ? { status: 401 } : { json: loginFixture });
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
  await expect(page.getByRole("button", { name: "Настройки аккаунта" })).toBeVisible();
  await expect(page).toHaveURL(/\/hire\/my\/profile$/);
  await page.reload();
  await expect(page.locator("main[aria-busy=true]")).toHaveText("внятно.");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  releaseReopen();
  await expect(page.getByRole("alert")).toContainText("Срок входа");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  expect(profileReads).toBe(0);
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(page.getByRole("button", { name: "Настройки аккаунта" })).toBeVisible();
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
    const slogan = page.getByRole("heading", { name: "Дело найдётся.", exact: true });
    await expect(slogan).toBeInViewport({ ratio: 1 });
    await expect(slogan).toHaveCSS("font-weight", "300");
    await expect(page.locator(".welcome-layout")).toHaveText("Дело найдётся.Продолжитьвнятно.");
    const positions = await page.locator(".welcome-layout").evaluate((el) => {
      const parts = [
        el.querySelector("h1"),
        el.querySelector("button"),
        el.querySelector(".welcome-brand"),
      ];
      return parts.map((part) => {
        if (!part) throw Error("Missing foreground element");
        const r = part.getBoundingClientRect();
        return { middle: r.left + r.width / 2, top: r.top, bottom: r.bottom };
      });
    });
    for (const part of positions) expect(Math.abs(part.middle - width / 2)).toBeLessThan(1);
    expect((positions[0].top + positions[0].bottom) / 2).toBeGreaterThan((height * 2) / 3);
    expect(positions[0].bottom).toBeLessThan(positions[1].top);
    expect(positions[1].bottom).toBeLessThan(positions[2].top);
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
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ json: loginFixture }));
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
  expect((brand?.y ?? Infinity) + (brand?.height ?? Infinity)).toBeLessThanOrEqual(416);
  expect(brand?.y).toBeGreaterThan((action?.y ?? 0) + (action?.height ?? 0));
  expect((action?.y ?? Infinity) + (action?.height ?? Infinity)).toBeLessThanOrEqual(416);
  await expect(page.locator(".welcome")).toHaveCSS("height", "440px");
});

test("the koi covers the welcome viewport without shifting or intercepting foreground content", async ({
  page,
}) => {
  await sdk(page);
  await page.route("**/api/v1/auth/telegram", (r) => r.fulfill({ status: 503 }));
  await page.goto("/");
  const retry = page.getByRole("button", { name: "Повторить" });
  await expect(retry).toBeEnabled();
  await expect(page.getByText("внятно.", { exact: true })).toHaveCount(1);
  for (const [w, h] of [
    [320, 440],
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    const result = await page.locator(".welcome").evaluate((main) => {
      const scene = main.querySelector<HTMLElement>(".welcome-koi");
      const ui = main.querySelector<HTMLElement>(".welcome-layout");
      if (!scene || !ui) throw Error("Missing welcome layers");
      const elements = [...ui.querySelectorAll("h1,[role=alert],button,.welcome-brand")];
      const boxes = () => elements.map((el) => el.getBoundingClientRect().toJSON());
      const before = boxes();
      const reachable = elements.every((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      const area = scene.getBoundingClientRect().toJSON();
      scene.style.display = "none";
      const after = boxes();
      scene.style.removeProperty("display");
      return {
        before,
        after,
        reachable,
        area,
        viewport: main.getBoundingClientRect().toJSON(),
        siblings: scene.parentElement === ui.parentElement,
        inFront: Number(getComputedStyle(ui).zIndex) > Number(getComputedStyle(scene).zIndex),
        pointer: getComputedStyle(scene).pointerEvents,
      };
    });
    expect(result.area).toEqual(result.viewport);
    expect(result.before).toHaveLength(4);
    expect(result.after).toEqual(result.before);
    expect(result.reachable && result.siblings && result.inFront).toBe(true);
    expect(result.pointer).toBe("none");
  }
});

test("swim path passes through each quadrant and reaches the screen margins", () => {
  const samples = Array.from({ length: 100 }, (_, seconds) => swimPose(1, 1, seconds));
  for (const axis of ["x", "y"] as const) {
    expect(Math.min(...samples.map((p) => p[axis]))).toBeLessThan(0.15);
    expect(Math.max(...samples.map((p) => p[axis]))).toBeGreaterThan(0.85);
  }
  expect(new Set(samples.map((p) => `${p.x > 0.5}:${p.y > 0.5}`)).size).toBe(4);
  const start = swimPose(390, 844, 0),
    end = swimPose(390, 844, 100);
  expect(end.x).toBeCloseTo(start.x, 6);
  expect(end.y).toBeCloseTo(start.y, 6);
  expect(end.heading).toBeCloseTo(start.heading, 6);
});
