// The browser tests (`pnpm test:e2e`, the test:e2e turbo task): Chromium against a running site,
// DOCS_URL (default http://127.0.0.1:3000). CI's docs-e2e job runs them against the production
// container, started with DOCS_PROBE=1 so the tests can read the resolvers' recorded ends.
//
// Two projects, run by test:e2e as two invocations, one after the other (docs/plan.html "Faster
// everywhere", S3): `parallel`, every spec that neither holds the server-wide search gate nor
// times anything, on 4 workers; then `serial`, the specs that do (SERIAL), on 1 worker, alone
// against the server. The two together run every spec: SERIAL is the one list both use.
import { defineConfig, devices } from "@playwright/test";

/** The specs that hold the search gate (search, playground) or time something (compile). */
const SERIAL = ["search.spec.ts", "playground.spec.ts", "compile.spec.ts", "compileSpeed.spec.ts"];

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
  projects: [
    { name: "parallel", testIgnore: SERIAL, use: { ...devices["Desktop Chrome"] } },
    { name: "serial", testMatch: SERIAL, use: { ...devices["Desktop Chrome"] } },
  ],
});
