import { defineConfig, devices } from "@playwright/test";

const url = "http://127.0.0.1:4173";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL: url, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command:
      "pnpm preview --bypass-lock --host 127.0.0.1 --port 4173 --strictPort",
    url,
    reuseExistingServer: !process.env.CI,
  },
});
