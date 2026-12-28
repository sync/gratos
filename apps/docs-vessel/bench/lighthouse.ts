// Lighthouse's mobile run (simulated throttling) on the four pages the site's own check runs on
// (apps/docs/scripts/lighthouse.ts): the scores, and the times behind them.
//
//   node bench/lighthouse.ts [rounds]
import { createServer } from "node:net";

import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";

import { record, report, turns, withSite } from "./sites.ts";
import type { Results } from "./sites.ts";

const rounds = Number(process.argv[2] ?? 8);

const PAGES = {
  home: "/",
  "the longest page": "/docs/relay",
  "GraphQL playground": "/playground",
  "compile playground": "/compile",
};
const TIMES = {
  "first contentful paint": "first-contentful-paint",
  "largest contentful paint": "largest-contentful-paint",
  "total blocking time": "total-blocking-time",
};

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });
  });

const shifts: Results = new Map();
const scores: Results = new Map();
const times: Results = new Map();
const port = await freePort();
const browser = await chromium.launch({ args: [`--remote-debugging-port=${String(port)}`] });
try {
  for (let round = 0; round < rounds; round += 1) {
    for (const name of turns(round)) {
      await withSite(name, async (site) => {
        for (const [page, path] of Object.entries(PAGES)) {
          const result = await lighthouse(`${site.origin}${path}`, {
            port,
            output: "json",
            logLevel: "error",
            onlyCategories: ["performance", "accessibility"],
          });
          if (result === undefined || result.lhr.runtimeError !== undefined) {
            throw new Error(
              `Lighthouse failed for ${path} on ${name}: ${result?.lhr.runtimeError?.message ?? "no result"}`,
            );
          }
          const { categories, audits } = result.lhr;
          for (const category of ["performance", "accessibility"]) {
            record(scores, `${page}: ${category}`, name, (categories[category]?.score ?? 0) * 100);
          }
          for (const [what, audit] of Object.entries(TIMES)) {
            record(times, `${page}: ${what}`, name, audits[audit]?.numericValue ?? Number.NaN);
          }
          const shift = audits["cumulative-layout-shift"]?.numericValue ?? Number.NaN;
          record(shifts, page, name, shift);
        }
      });
    }
  }
} finally {
  await browser.close();
}
report("Lighthouse", "score of 100", scores);
report("Lighthouse, a slow phone", "ms", times);
report("Lighthouse, layout shift", "0: nothing moves", shifts);
