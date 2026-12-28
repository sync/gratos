// The docs site's own browser tests (apps/docs/e2e), run against this app, and the few that only
// this app needs (e2e/). DOCS_URL names the running server, as in apps/docs/playwright.config.ts.
import { defineConfig, devices } from "@playwright/test";

import { EXCLUDED } from "./e2e/excluded.ts";

const use = { ...devices["Desktop Chrome"] };

/** A title that matches none of the tests this app does not run. */
const excluded = new RegExp(
  EXCLUDED.map(({ title }) => title.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join("|"),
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
      testMatch: ["site.spec.ts", "design.spec.ts"],
      grepInvert: excluded,
      use,
    },
    { name: "vessel", testDir: "e2e", use },
    // It holds the server-wide search gate: alone against the server.
    {
      name: "search",
      testDir: "../docs/e2e",
      testMatch: "search.spec.ts",
      grepInvert: excluded,
      dependencies: ["site", "vessel"],
      use,
    },
  ],
});
