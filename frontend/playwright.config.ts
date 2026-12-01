import { defineConfig } from "@playwright/test";

export default defineConfig({
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    {
      name: "webkit",
      testMatch: ["**/ui-01.spec.ts", "**/welcome.spec.ts", "**/offer-editor.spec.ts"],
      use: { browserName: "webkit" },
    },
  ],
  testDir: "./tests",
  use: { baseURL: "http://127.0.0.1:4173", viewport: { width: 390, height: 844 } },
  webServer: [
    {
      command: "npm run dev -- --host 127.0.0.1 --port 4173 --strictPort",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: !process.env.CI,
    },
    {
      command:
        "npm run build && npm exec -- vite preview --host 127.0.0.1 --port 4174 --strictPort",
      url: "http://127.0.0.1:4174",
      reuseExistingServer: !process.env.CI,
    },
  ],
});
