// The docs site's own browser tests (apps/docs/e2e), run against this app, and the few that only
// this app needs (e2e/). DOCS_URL names the running server, as in apps/docs/playwright.config.ts.
import { defineConfig, devices } from "@playwright/test";

import { EXCLUDED } from "./e2e/excluded.ts";

const use = { ...devices["Desktop Chrome"] };

/** The titles of the tests this app does not run. */
const excluded = EXCLUDED.map(
  ({ title }) => new RegExp(title.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)),
);

export default defineConfig({
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env["CI"] === undefined ? "list" : [["list"], ["github"]],
  use: {
    baseURL: process.env["DOCS_URL"] ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "site",
      testDir: "../docs/e2e",
      testMatch: ["site.spec.ts", "design.spec.ts", "compile.spec.ts"],
      grepInvert: excluded,
      use,
    },
    { name: "vessel", testDir: "e2e", testMatch: "navigation.spec.ts", use },
    // Two servers, one of the next build (DOCS_URL_B), and servers these tests start themselves.
    { name: "deploy", testDir: "e2e", testMatch: ["deploy.spec.ts", "host.spec.ts"], use },
    // These hold the server-wide search gate, or its playground's slots: alone against the server.
    {
      name: "alone",
      testDir: "../docs/e2e",
      testMatch: ["search.spec.ts", "playground.spec.ts", "compileSpeed.spec.ts"],
      grepInvert: excluded,
      dependencies: ["site", "vessel"],
      workers: 1,
      use,
    },
    {
      name: "limits",
      testDir: "e2e",
      testMatch: "limits.spec.ts",
      dependencies: ["alone"],
      workers: 1,
      use,
    },
  ],
});
