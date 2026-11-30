// Screenshots for the design council (docs/plan.html, "Design"): full-page shots of a fixed set
// of pages, at 1440 and 390 px wide, in light and dark, against a running site (DOCS_URL, default
// http://127.0.0.1:3000). It also shoots the same kinds of page on the two reference sites into
// <dir>/reference/: those are for the review only, and are never committed (keep <dir> outside the
// repo; apps/docs/screenshots/ is gitignored). Not part of `pnpm check`.
//
//   node scripts/screenshots.ts <dir> [--no-reference] [--only=<name>]
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { chromium } from "@playwright/test";
import type { Browser } from "@playwright/test";

const args = process.argv.slice(2);
const dir = args.find((arg) => !arg.startsWith("--"));
if (dir === undefined) {
  process.stderr.write(
    "usage: node scripts/screenshots.ts <dir> [--no-reference] [--only=<name>]\n",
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
      if (shot.themeKey !== undefined) {
        await context.addInitScript(
          ([key, value]) => {
            try {
              localStorage.setItem(key, value);
            } catch {
              // Storage is optional.
            }
          },
          [shot.themeKey, theme] as const,
        );
      }
      const page = await context.newPage();
      try {
        await page.goto(shot.url, { waitUntil: "networkidle", timeout: 60_000 });
        await page.evaluate(() => document.fonts.ready);
        const file = join(target, `${shot.name}-${width}-${theme}.png`);
        await page.screenshot({ path: file, fullPage: true });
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
  for (const shot of ours) {
    if (only === undefined || shot.name === only) {
      oursFailed += await shoot(browser, shot, out);
    }
  }
  if (!args.includes("--no-reference")) {
    const target = join(out, "reference");
    mkdirSync(target, { recursive: true });
    for (const shot of references) {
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
