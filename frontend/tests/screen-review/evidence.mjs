import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function swipe(page, cdp, up = true) {
  const box = await page.locator(".sc-viewport").boundingBox();
  const x = box.x + box.width * 0.52,
    first = box.y + box.height * (up ? 0.83 : 0.38),
    last = box.y + box.height * (up ? 0.18 : 0.7);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y: first }],
  });
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: first + ((last - first) * i) / 12 }],
    });
    await pause(24);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
export async function sheet(ctx, dir, theme, types) {
  const helper = await ctx.newPage();
  const pngs = await Promise.all(
    types.map(async (name) =>
      (await readFile(resolve(dir, theme + "-" + name + ".png"))).toString("base64"),
    ),
  );
  const data = await helper.evaluate(async (shots) => {
    const canvas = document.createElement("canvas");
    canvas.width = 390 * 3 + 12 * 4;
    canvas.height = 844 * 2 + 12 * 3;
    const c = canvas.getContext("2d");
    c.fillStyle = "#888";
    c.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < shots.length; i++) {
      const img = new Image();
      img.src = "data:image/png;base64," + shots[i];
      await img.decode();
      c.drawImage(img, 12 + (i % 3) * 402, 12 + Math.floor(i / 3) * 856);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  }, pngs);
  await writeFile(resolve(dir, theme + "-overview.png"), Buffer.from(data, "base64"));
  await helper.close();
}
// Capture the actual Chromium surface during gestures. Canvas encoding keeps the review portable on Windows.
export async function movie(page, ctx, dir, actions) {
  const encoder = await ctx.newPage();
  await encoder.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 390;
    canvas.height = 844;
    const c = canvas.getContext("2d");
    const stream = canvas.captureStream(20);
    const rec = new MediaRecorder(stream, {
      mimeType: "video/webm;codecs=vp8",
      videoBitsPerSecond: 1100000,
    });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    window.drawReview = async (data) => {
      const img = new Image();
      img.src = "data:image/jpeg;base64," + data;
      await img.decode();
      c.drawImage(img, 0, 0);
    };
    window.stopReview = () =>
      new Promise((resolve) => {
        rec.onstop = () => {
          const rd = new FileReader();
          rd.onload = () => resolve(rd.result.split(",")[1]);
          rd.readAsDataURL(new Blob(chunks, { type: "video/webm" }));
          for (const track of stream.getTracks()) track.stop();
        };
        rec.stop();
      });
    rec.start();
  });
  await page.bringToFront();
  await page.locator('.sc-slide[data-current="true"] .sc-card').waitFor();
  let active = true;
  const capture = (async () => {
    while (active) {
      const shot = await page.screenshot({ type: "jpeg", quality: 80 });
      await encoder.evaluate((data) => window.drawReview(data), shot.toString("base64"));
      await pause(45);
    }
  })();
  try {
    await pause(550);
    await actions();
    await pause(600);
  } finally {
    active = false;
    await capture;
  }
  const data = await encoder.evaluate(() => window.stopReview());
  await encoder.close();
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 12000) throw Error("Empty recording");
  await writeFile(resolve(dir, "screen-cards-swipe.webm"), bytes);
}
