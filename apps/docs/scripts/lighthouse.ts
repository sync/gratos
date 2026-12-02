// Lighthouse against a running site (docs/plan.html D5, "Done when"): DOCS_URL, default
// http://127.0.0.1:3000; CI's docs-e2e job runs it against the production container
// (`pnpm test:lighthouse`, the test:lighthouse turbo task).
//
// Lighthouse's default configuration is the mobile one, with simulated throttling. Each page runs
// three times in Playwright's Chromium, and the median of each category's score must be 90 or more
// for performance and for accessibility, on the home page, on the longest page (by its rendered
// body: Relay), on the playground and on the compile playground. It prints every run's scores and
// the medians, and exits non-zero when a median falls short.
import { createServer } from "node:net";

import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";

const base = process.env["DOCS_URL"] ?? "http://127.0.0.1:3000";
const PAGES = [
  { name: "home", path: "/" },
  { name: "longest (Relay)", path: "/docs/relay" },
  { name: "playground", path: "/playground" },
  { name: "compile playground", path: "/compile" },
] as const;
const CATEGORIES = ["performance", "accessibility"] as const;
const RUNS = 3;
const THRESHOLD = 90;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });
  });

const median = (values: ReadonlyArray<number>): number => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const port = await freePort();
const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
let failed = false;
try {
  for (const { name, path } of PAGES) {
    const scores: Record<(typeof CATEGORIES)[number], Array<number>> = {
      performance: [],
      accessibility: [],
    };
    for (let run = 1; run <= RUNS; run += 1) {
      const result = await lighthouse(`${base}${path}`, {
        port,
        output: "json",
        logLevel: "error",
        onlyCategories: [...CATEGORIES],
      });
      if (result === undefined) {
        throw new Error(`Lighthouse returned no result for ${path}.`);
      }
      const line = CATEGORIES.map((category) => {
        const score = Math.round((result.lhr.categories[category]?.score ?? 0) * 100);
        scores[category].push(score);
        return `${category} ${score}`;
      });
      const errors =
        result.lhr.runtimeError === undefined ? "" : ` (${result.lhr.runtimeError.message})`;
      process.stdout.write(`${name} ${path}, run ${run}: ${line.join(", ")}${errors}\n`);
    }
    const medians = CATEGORIES.map((category) => {
      const value = median(scores[category]);
      if (value < THRESHOLD) {
        failed = true;
      }
      return `${category} ${value}`;
    });
    process.stdout.write(`${name} ${path}, median of ${RUNS}: ${medians.join(", ")}\n`);
  }
} finally {
  await browser.close();
}
if (failed) {
  process.stderr.write(`A median is under ${THRESHOLD}.\n`);
  process.exit(1);
}
