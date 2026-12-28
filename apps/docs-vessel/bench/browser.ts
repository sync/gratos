// The browser's side, in Chromium: what a first visit loads, and how long moving around takes, from
// the reader's action to what they see, with no added network delay and with 100 ms a request.
//
//   node bench/browser.ts [rounds]
import { chromium } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

import { record, report, start, turns, wait } from "./sites.ts";
import type { Results } from "./sites.ts";

const rounds = Number(process.argv[2] ?? 8);

const VISITS = {
  home: "/",
  "a docs page": "/docs/getting-started",
  "the longest page": "/docs/relay",
  changelog: "/changelog",
  "GraphQL playground": "/playground",
  "compile playground": "/compile",
};
const KINDS: Readonly<Record<string, string>> = {
  Document: "HTML",
  Script: "JavaScript",
  Stylesheet: "CSS",
  Font: "fonts",
};

const hydrated = (page: Page) =>
  page.locator("html[data-hydrated=true]").waitFor({ state: "attached" });

/** What a first visit to `url` loads, in KB as sent, by kind, and its requests. */
const visit = async (browser: Browser, url: string) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  const kinds = new Map<string, string>();
  const sums = new Map(
    [...Object.values(KINDS), "the rest", "in all", "requests"].map((kind) => [kind, 0]),
  );
  const add = (what: string, value: number) => {
    sums.set(what, (sums.get(what) ?? 0) + value);
  };
  session.on("Network.responseReceived", ({ requestId, type }) => {
    kinds.set(requestId, KINDS[type] ?? "the rest");
  });
  session.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
    add(kinds.get(requestId) ?? "the rest", encodedDataLength / 1000);
    add("in all", encodedDataLength / 1000);
    add("requests", 1);
  });
  await session.send("Network.enable");
  await page.goto(url, { waitUntil: "networkidle" });
  await hydrated(page);
  await wait(300);
  await context.close();
  return sums;
};

/**
 * Does `act` in the page, and gives the time from there until all of `shown` does: each selector's
 * first element, with its text in it.
 * Measured in the page, at the change that shows it.
 */
const until = (
  page: Page,
  act: { readonly click: string } | { readonly type: string } | "back",
  shown: Readonly<Record<string, string>>,
): Promise<number> =>
  page.evaluate(
    ([action, wanted]) =>
      new Promise<number>((resolve) => {
        const from = performance.now();
        const check = () => {
          const there = Object.entries(wanted).every(
            ([selector, text]) =>
              document.querySelector(selector)?.textContent.includes(text) === true,
          );
          if (there) {
            observer.disconnect();
            resolve(performance.now() - from);
          }
        };
        const observer = new MutationObserver(check);
        observer.observe(document, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        });
        if (action === "back") {
          history.back();
        } else if ("click" in action) {
          document.querySelector<HTMLElement>(action.click)?.click();
        } else {
          const field = document.querySelector<HTMLInputElement>("input[role=combobox]");
          if (field !== null) {
            // The browser's own setter: React replaces the field's, to see what changed it.
            Reflect.set(HTMLInputElement.prototype, "value", action.type, field);
            field.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
        check();
      }),
    [act, shown] as const,
  );

/** The sidebar's link to a docs page. */
const sidebar = (slug: string) => `.docs-sidebar a[href="/docs/${slug}"]`;

const TITLE = "[data-testid=title]";
const RELATED = "[data-testid=related]";

const move = async (
  browser: Browser,
  origin: string,
  delay: number,
  add: (what: string, ms: number) => void,
) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: delay,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await page.goto(`${origin}/docs/getting-started`, { waitUntil: "networkidle" });
  await hydrated(page);
  const at = `${String(delay)} ms`;
  /** Until the page has everything, and the reader has looked at it. */
  const rest = () => wait(500 + 3 * delay);
  add(
    `a docs page's title, ${at}`,
    await until(page, { click: sidebar("cli") }, { [TITLE]: "CLI" }),
  );
  await rest();
  add(
    `a docs page, its deferred part included, ${at}`,
    await until(
      page,
      { click: sidebar("configuration") },
      { [TITLE]: "Configuration", [RELATED]: "" },
    ),
  );
  await rest();
  add(`Back to a docs page, ${at}`, await until(page, "back", { [TITLE]: "CLI" }));
  await rest();
  add(
    `the changelog, whose code is new, ${at}`,
    await until(
      page,
      { click: '.site-nav a[href="/changelog"]' },
      { "[data-testid=changelog-entry]": "" },
    ),
  );
  await rest();
  await page.keyboard.press("/");
  await page.locator("input[role=combobox]").waitFor();
  add(
    `the first search result, ${at}`,
    await until(page, { type: "relay" }, { "[role=option]": "" }),
  );
  await context.close();
};

const visits: Results = new Map();
const moves: Results = new Map();
const loads: Results = new Map();

const browser = await chromium.launch();
try {
  for (let round = 0; round < rounds; round += 1) {
    for (const name of turns(round)) {
      const site = await start(name);
      // Both have answered everything once.
      for (const path of Object.values(VISITS)) {
        await fetch(`${site.origin}${path}`).then((answer) => answer.text());
      }
      if (round === 0) {
        for (const [what, path] of Object.entries(VISITS)) {
          for (const [kind, sum] of await visit(browser, `${site.origin}${path}`)) {
            record(visits, `${what}: ${kind}`, name, sum);
          }
        }
      }
      for (const [what, path] of Object.entries(VISITS)) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const from = performance.now();
        await page.goto(`${site.origin}${path}`, { waitUntil: "commit" });
        await hydrated(page);
        record(loads, `${what}, until it works`, name, performance.now() - from);
        await context.close();
      }
      for (const delay of [0, 100]) {
        await move(browser, site.origin, delay, (what, ms) => {
          record(moves, what, name, ms);
        });
      }
      await site.stop();
    }
  }
} finally {
  await browser.close();
}
report("First visit", "KB as sent, or requests", visits);
report("First visit, time", "ms", loads);
report("Moving around", "ms", moves);
