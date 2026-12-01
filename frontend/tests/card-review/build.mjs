import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

export async function buildReview(directory) {
  const here = dirname(fileURLToPath(import.meta.url));
  const result = await build({
    root: resolve(here, "../.."),
    configFile: false,
    plugins: [react()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: { entry: resolve(here, "Review.tsx"), formats: ["iife"], name: "VacancyReview" },
    },
  });
  const assets = (Array.isArray(result) ? result[0] : result).output;
  const js = assets.find((a) => a.type === "chunk").code.replace(/<\/script/gi, "<\\/script");
  const css = assets.find((a) => a.fileName.endsWith(".css")).source;
  const license = await readFile(resolve(here, "../../public/licenses/Manrope-OFL.txt"), "utf8");
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'"><title>внятно · Предложения</title><style>${css}</style></head><body><div id="root"></div><template id="manrope-license">${license}</template><script>${js}</script></body></html>`;
  await mkdir(directory, { recursive: true });
  const file = resolve(directory, "vacancy-cards.html");
  await writeFile(file, html);
  return file;
}
