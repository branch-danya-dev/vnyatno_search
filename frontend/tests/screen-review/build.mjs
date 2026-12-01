import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
export const directory = resolve(here, "../../test-results/ui04b");
export const site = resolve(directory, "site");
await mkdir(site, { recursive: true });
const result = await build({
  root: resolve(here, "../.."),
  configFile: false,
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: { entry: resolve(here, "Review.tsx"), formats: ["iife"], name: "ScreenReview" },
  },
});
const assets = (Array.isArray(result) ? result[0] : result).output;
const js = assets.find((a) => a.type === "chunk").code.replace(/<\/script/gi, "<\\/script");
const css = assets.find((a) => a.fileName.endsWith(".css")).source;
await writeFile(
  resolve(site, "index.html"),
  `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>внятно · Просмотр карточек</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
);
for (const f of ["serve.py", "records.json", "README.md"])
  await copyFile(resolve(here, f), resolve(site, f));
await copyFile(
  resolve(here, "../../src/welcome/assets/platinum-koi.png"),
  resolve(site, "koi.png"),
);
await copyFile(
  resolve(here, "../../public/licenses/Manrope-OFL.txt"),
  resolve(site, "Manrope-OFL.txt"),
);
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const snapshot = JSON.parse(
  execFileSync(python, ["serve.py", "--snapshot"], { cwd: site, encoding: "utf8" }),
);
for (const row of snapshot)
  if (row.media?.src === "/media/koi.png")
    row.media.src =
      "data:image/png;base64," + (await readFile(resolve(site, "koi.png"))).toString("base64");
const html = await readFile(resolve(site, "index.html"), "utf8");
const seeded = JSON.stringify(snapshot).replace(/</g, "\\u003c");
const ofl = await readFile(resolve(site, "Manrope-OFL.txt"), "utf8");
await writeFile(
  resolve(directory, "screen-cards.html"),
  html.replace(
    "<body>",
    () =>
      "<body><template>" +
      ofl +
      "</template><script>window.screenReviewSnapshot=" +
      seeded +
      ";</script>",
  ),
);
execFileSync(
  python,
  [
    "-m",
    "zipfile",
    "-c",
    resolve(directory, "screen-cards-review.zip"),
    "serve.py",
    "records.json",
    "index.html",
    "koi.png",
    "Manrope-OFL.txt",
    "README.md",
  ],
  { cwd: site },
);
console.log("Screen review:", site);
