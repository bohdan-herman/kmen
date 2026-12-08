import { defineConfig, devices } from "@playwright/test";

const PORT = 3000;
const isCI = process.env.CI === "true";

/**
 * End-to-end tests run against the OpenNext build in workerd
 * (`opennextjs-cloudflare preview`), i.e. the same runtime, proxy and bindings
 * as the deployed Worker. Build first: `npm run cf:build`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `npx opennextjs-cloudflare preview --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
});
