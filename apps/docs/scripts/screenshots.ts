// Screenshots for the design council (docs/plan.html, "Design"): full-page shots of a fixed set
// of pages, at 1440 and 390 px wide, in light and dark, against a running site (DOCS_URL, default
// http://127.0.0.1:3000). It also shoots the same kinds of page on the two reference sites into
// <dir>/reference/: those are for the review only, and are never committed (keep <dir> outside the
// repo; apps/docs/screenshots/ is gitignored). Not part of `pnpm check`.
//
// `--search` shoots search instead (docs/plan.html D6): the ⌘K palette open with a typed query and
// every stage in, waiting for its first stage ("Searching…", its request held), with no match,
// and empty with recent searches, as the window shows them; the /search page, whole; and, into
// reference/, both reference sites' search dialogs with a typed query.
//
//   node scripts/screenshots.ts <dir> [--search] [--no-reference] [--only=<name>]
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { chromium } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

const args = process.argv.slice(2);
const dir = args.find((arg) => !arg.startsWith("--"));
if (dir === undefined) {
  process.stderr.write(
    "usage: node scripts/screenshots.ts <dir> [--search] [--no-reference] [--only=<name>]\n",
  );
  process.exit(1);
}
const out = resolve(dir);
const only = args.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
const base = process.env["DOCS_URL"] ?? "http://127.0.0.1:3000";

interface Shot {
  /** The file name's stem. */
  readonly name: string;
  readonly url: string;
  /**
   * The localStorage key the site keeps its theme choice in, set to light or dark before the page
   * loads; without one, the page follows the browser's colour scheme (set too).
   */
  readonly themeKey?: string;
  /** Values to store before the page loads (as the theme is). */
  readonly storage?: Readonly<Record<string, string>>;
  /** What to do once the page is loaded, before the shot (open the search, type). */
  readonly act?: (page: Page) => Promise<void>;
  /** The whole page (default), or the window only (a dialog over the page). */
  readonly fullPage?: boolean;
}

/** Ours: the home page, Getting started, a long page with samples and callouts, the changelog. */
const ours: ReadonlyArray<Shot> = [
  { name: "home", url: `${base}/`, themeKey: "gratos-theme" },
  { name: "getting-started", url: `${base}/docs/getting-started`, themeKey: "gratos-theme" },
  // Docblock tags › Types: seven samples and three callouts.
  { name: "long-types", url: `${base}/docs/types`, themeKey: "gratos-theme" },
  { name: "changelog", url: `${base}/changelog`, themeKey: "gratos-theme" },
];

/** The same kinds of page on both reference sites: their home, a docs page with code, a long page. */
const references: ReadonlyArray<Shot> = [
  { name: "reactrouter-home", url: "https://reactrouter.com/home" },
  {
    name: "reactrouter-docs",
    url: "https://reactrouter.com/start/framework/routing",
  },
  {
    name: "reactrouter-long",
    url: "https://reactrouter.com/start/framework/data-loading",
  },
  // grats.capt.dev is Docusaurus, which keeps its theme in localStorage ("theme").
  { name: "grats-home", url: "https://grats.capt.dev/", themeKey: "theme" },
  {
    name: "grats-docs",
    url: "https://grats.capt.dev/docs/getting-started/quick-start/",
    themeKey: "theme",
  },
  {
    name: "grats-long",
    url: "https://grats.capt.dev/docs/docblock-tags/types/",
    themeKey: "theme",
  },
];

/** Opens our palette from its button. */
const openPalette = async (page: Page) => {
  await page.locator("html[data-hydrated=true]").waitFor({ state: "attached" });
  await page.getByRole("banner").getByRole("link", { name: "Search", exact: true }).click();
  await page.getByRole("combobox", { name: "Search the documentation" }).waitFor();
  // The opening animation.
  await page.waitForTimeout(300);
};

/** Ours, with --search: the palette (typed, and empty with recent searches), and /search. */
const oursSearch: ReadonlyArray<Shot> = [
  {
    name: "search-palette",
    url: `${base}/docs/getting-started`,
    themeKey: "gratos-theme",
    fullPage: false,
    act: async (page) => {
      await openPalette(page);
      await page
        .getByRole("combobox", { name: "Search the documentation" })
        .pressSequentially("relay", { delay: 60 });
      await page.locator('.search-options[data-query="relay"][data-stage="RANKED"]').waitFor();
      await page.waitForTimeout(200);
    },
  },
  {
    name: "search-searching",
    url: `${base}/docs/getting-started`,
    themeKey: "gratos-theme",
    fullPage: false,
    act: async (page) => {
      // The search's request never answers: the palette waits for its first stage.
      await page.route("**/graphql", async (route) => {
        if (route.request().headers()["accept"] !== "text/event-stream") {
          await route.continue();
        }
      });
      await openPalette(page);
      await page
        .getByRole("combobox", { name: "Search the documentation" })
        .pressSequentially("relay", { delay: 60 });
      await page.locator(".search-pending").waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    name: "search-empty",
    url: `${base}/docs/getting-started`,
    themeKey: "gratos-theme",
    fullPage: false,
    act: async (page) => {
      await openPalette(page);
      await page
        .getByRole("combobox", { name: "Search the documentation" })
        .pressSequentially("zzqqxx", { delay: 60 });
      await page.locator('.search-options[data-query="zzqqxx"][data-stage="RANKED"]').waitFor({
        state: "attached",
      });
      await page.waitForTimeout(200);
    },
  },
  {
    name: "search-recent",
    url: `${base}/docs/getting-started`,
    themeKey: "gratos-theme",
    storage: {
      "gratos-recent-searches": JSON.stringify(["defer", "effect layer", "subscriptions"]),
    },
    fullPage: false,
    act: openPalette,
  },
  { name: "search-page", url: `${base}/search?q=relay`, themeKey: "gratos-theme" },
];

/** Opens a reference site's search with its shortcut, and types `query`. */
const typeInSearch = (query: string) => async (page: Page) => {
  await page.waitForTimeout(500);
  await page.keyboard.press("ControlOrMeta+k");
  await page.waitForTimeout(500);
  await page.keyboard.type(query, { delay: 80 });
  // Their results come from a search service: give them time.
  await page.waitForTimeout(2500);
};

/** The reference sites' search dialogs, with a typed query. */
const referencesSearch: ReadonlyArray<Shot> = [
  {
    name: "reactrouter-search",
    url: "https://reactrouter.com/start/framework/routing",
    fullPage: false,
    act: typeInSearch("loader"),
  },
  {
    name: "grats-search",
    url: "https://grats.capt.dev/docs/getting-started/quick-start/",
    themeKey: "theme",
    fullPage: false,
    act: typeInSearch("subscription"),
  },
];

const WIDTHS = [1440, 390] as const;
const THEMES = ["light", "dark"] as const;

/** Takes `shot` at every width and theme; resolves to how many of its captures failed. */
const shoot = async (browser: Browser, shot: Shot, target: string): Promise<number> => {
  let failed = 0;
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        deviceScaleFactor: width === 390 ? 2 : 1,
        colorScheme: theme,
        isMobile: width === 390,
        hasTouch: width === 390,
      });
      const stored = new Map(Object.entries(shot.storage ?? {}));
      if (shot.themeKey !== undefined) {
        stored.set(shot.themeKey, theme);
      }
      await context.addInitScript(
        (entries) => {
          try {
            for (const [key, value] of entries) {
              localStorage.setItem(key, value);
            }
          } catch {
            // Storage is optional.
          }
        },
        [...stored],
      );
      const page = await context.newPage();
      try {
        await page.goto(shot.url, { waitUntil: "networkidle", timeout: 60_000 });
        await page.evaluate(() => document.fonts.ready);
        await shot.act?.(page);
        const file = join(target, `${shot.name}-${width}-${theme}.png`);
        await page.screenshot({ path: file, fullPage: shot.fullPage ?? true });
        process.stdout.write(`${file}\n`);
      } catch (error) {
        failed += 1;
        process.stderr.write(`${shot.url} (${width}, ${theme}): ${String(error)}\n`);
      } finally {
        await context.close();
      }
    }
  }
  return failed;
};

const browser = await chromium.launch();
// Our pages' captures are required; the reference sites' are best effort (a site can be down).
let oursFailed = 0;
try {
  mkdirSync(out, { recursive: true });
  const search = args.includes("--search");
  for (const shot of search ? oursSearch : ours) {
    if (only === undefined || shot.name === only) {
      oursFailed += await shoot(browser, shot, out);
    }
  }
  if (!args.includes("--no-reference")) {
    const target = join(out, "reference");
    mkdirSync(target, { recursive: true });
    for (const shot of search ? referencesSearch : references) {
      if (only === undefined || shot.name === only) {
        await shoot(browser, shot, target);
      }
    }
  }
} finally {
  await browser.close();
}
if (oursFailed > 0) {
  process.stderr.write(`${oursFailed} capture(s) of this site failed.\n`);
  process.exitCode = 1;
}
