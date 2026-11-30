// The browser tests (`pnpm test:e2e`, the test:e2e turbo task): Chromium against a running site,
// DOCS_URL (default http://127.0.0.1:3000). CI's docs-e2e job runs them against the production
// container, started with DOCS_PROBE=1 so the tests can read the resolvers' recorded ends.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env["CI"] === undefined ? "list" : [["list"], ["github"]],
  use: {
    baseURL: process.env["DOCS_URL"] ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
