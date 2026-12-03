// The browser half of D5's "Done when" (docs/plan.html), against a running site (DOCS_URL; the
// production container in CI):
//
// - axe reports no serious or critical violation on any route (the home page, every page in
//   content/nav.json, the changelog, /license, /search, /playground and /compile), in light and
//   dark, at 1440 and 390 px: one load per route, the theme and the width switched in place;
// - the keyboard works: the theme control, a sample's tabs (and, on a phone, the file each shows),
//   the copy buttons, the sidebar's collapsible groups, "On this page" (the column and the row),
//   the mobile drawer (open, focus trap, Escape, close on navigation) and the skip link;
// - no flash: with dark stored, no frame before or after the first paint is light, and the
//   hydration warns about nothing.
import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

/** The page backgrounds (app/styles/site.css: Paper, light and dark). */
const LIGHT_PAPER = "rgb(250, 251, 253)";
const DARK_PAPER = "rgb(13, 17, 32)";

/** Stores a theme choice before any page script runs, as the theme control would. */
const storeTheme = (context: BrowserContext | Page, choice: Theme | "system") =>
  context.addInitScript((value) => {
    try {
      localStorage.setItem("gratos-theme", value);
    } catch {
      // Storage is optional.
    }
  }, choice);

/** What the no-flash probe records on each animation frame. */
interface Frame {
  readonly theme?: string | undefined;
  readonly background: string;
}

const isFrame = (value: unknown): value is Frame =>
  typeof value === "object" &&
  value !== null &&
  "background" in value &&
  typeof value.background === "string";

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();

/**
 * Every route: the home page, each page content/nav.json lists, the changelog, /license, the
 * search page and the playground (the palette has its own axe test, e2e/search.spec.ts, and the
 * playground with payloads on screen its own, e2e/playground.spec.ts).
 */
const nav: unknown = JSON.parse(
  readFileSync(new URL("../content/nav.json", import.meta.url), "utf8"),
);
const navPages = (value: unknown): ReadonlyArray<string> =>
  typeof value === "object" &&
  value !== null &&
  "sections" in value &&
  Array.isArray(value.sections)
    ? value.sections.flatMap((section: unknown) =>
        typeof section === "object" &&
        section !== null &&
        "pages" in section &&
        Array.isArray(section.pages)
          ? section.pages.filter((slug: unknown) => typeof slug === "string")
          : [],
      )
    : [];
const AXE_PAGES = [
  "/",
  ...navPages(nav).map((slug) => `/docs/${slug}`),
  "/changelog",
  "/license",
  "/search?q=relay",
  "/playground",
  "/compile",
];
const WIDTHS = [1440, 390] as const;

test("the axe routes are every page in content/nav.json, and the site's own", () => {
  expect(AXE_PAGES.length).toBeGreaterThan(50);
  expect(AXE_PAGES).toContain("/docs/effect");
  expect(AXE_PAGES).toContain("/docs/server-http");
  expect(AXE_PAGES).toContain("/search?q=relay");
  expect(AXE_PAGES).toContain("/playground");
});

test.describe("axe: no serious or critical violation", () => {
  // One test per route, the routes on every worker at once: each loads its page once, then
  // switches the theme (as the theme control does) and the width in place, and runs axe in all
  // four. The first paint in each theme is the no-flash
  // test's (below).
  test.describe.configure({ mode: "parallel" });
  for (const path of AXE_PAGES) {
    test(path, async ({ page }) => {
      await page.setViewportSize({ width: WIDTHS[0], height: 900 });
      await storeTheme(page, THEMES[0]);
      await page.goto(path);
      await hydrated(page);
      const found: Array<unknown> = [];
      for (const theme of THEMES) {
        // As the theme control's chooseTheme does (app/components/theme.tsx): store the choice,
        // set it on the root, and announce it, so the boot script applies it (data-theme and
        // color-scheme) and the control checks its radio.
        await page.evaluate((value) => {
          localStorage.setItem("gratos-theme", value);
          document.documentElement.dataset["themeChoice"] = value;
          window.dispatchEvent(new Event("gratos-theme"));
        }, theme);
        const root = page.locator("html");
        await expect(root).toHaveAttribute("data-theme", theme);
        await expect(root).toHaveCSS("color-scheme", theme);
        await expect(page.locator(`input[name="theme"][value="${theme}"]`).first()).toBeChecked();
        // The page is painted in that theme, as a load in it would be.
        await expect(page.locator("body")).toHaveCSS(
          "background-color",
          theme === "dark" ? DARK_PAPER : LIGHT_PAPER,
        );
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          const results = await new AxeBuilder({ page }).analyze();
          found.push(
            ...results.violations
              .filter(
                (violation) => violation.impact === "serious" || violation.impact === "critical",
              )
              .map((violation) => ({
                theme,
                width,
                id: violation.id,
                impact: violation.impact,
                nodes: violation.nodes.map((node) => node.target.join(" ")).slice(0, 5),
              })),
          );
        }
      }
      expect(found).toEqual([]);
    });
  }
});

test("the theme control works from the keyboard, and System follows the system live", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme-choice", "system");
  await expect(root).toHaveAttribute("data-theme", "light");

  // Tab reaches the checked radio; the arrow keys move the choice, as in any radio group.
  const system = page.getByRole("radio", { name: "System" });
  await system.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeFocused();
  await expect(root).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => localStorage.getItem("gratos-theme"))).toBe("dark");
  await expect(page.locator("body")).toHaveCSS("background-color", DARK_PAPER);

  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(page.locator("body")).toHaveCSS("background-color", LIGHT_PAPER);

  // System follows prefers-color-scheme as it changes, with no reload.
  await page.keyboard.press("ArrowLeft");
  await expect(system).toBeChecked();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");

  // The choice survives a reload.
  await page.getByRole("radio", { name: "Dark" }).check();
  await page.reload();
  await hydrated(page);
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
});

test("with dark stored, no frame is light, and hydration warns about nothing", async ({ page }) => {
  const messages: Array<string> = [];
  page.on("console", (message) => {
    messages.push(`${message.type()}: ${message.text()}`);
  });
  await page.emulateMedia({ colorScheme: "light" });
  await storeTheme(page, "dark");
  // Runs before any of the page's scripts: samples the root's theme and background on every
  // animation frame from the document's start, the first paint included.
  await page.addInitScript(() => {
    const frames: Array<{ theme: string | undefined; background: string }> = [];
    Object.assign(window, { themeFrames: frames });
    const sample = () => {
      const root = document.documentElement;
      frames.push({
        theme: root.dataset["theme"],
        background: getComputedStyle(document.body ?? root).backgroundColor,
      });
      if (frames.length < 60) {
        requestAnimationFrame(sample);
      }
    };
    requestAnimationFrame(sample);
  });
  await page.goto("/docs/types");
  await hydrated(page);
  await page.waitForFunction(
    () =>
      "themeFrames" in window &&
      Array.isArray(window.themeFrames) &&
      window.themeFrames.length >= 60,
  );
  const sampled: unknown = await page.evaluate(() =>
    "themeFrames" in window ? window.themeFrames : [],
  );
  const frames: Array<Frame> = Array.isArray(sampled) ? sampled.filter(isFrame) : [];
  expect(frames.length).toBeGreaterThanOrEqual(60);
  expect(frames.filter((frame) => frame.theme !== "dark")).toEqual([]);
  expect(frames.filter((frame) => frame.background === LIGHT_PAPER)).toEqual([]);
  expect(frames.some((frame) => frame.background === DARK_PAPER)).toBe(true);
  expect(messages.filter((message) => /hydrat|mismatch|error|warn/i.test(message))).toEqual([]);
});

test("a sample's tabs work from the keyboard", async ({ page }) => {
  await page.goto("/docs/types");
  await hydrated(page);
  const sample = page.locator(".code-sample").first();
  const typescript = sample.getByRole("tab", { name: "TypeScript" });
  const graphql = sample.getByRole("tab", { name: "Generated SDL", exact: true });
  await expect(typescript).toHaveAttribute("aria-selected", "true");
  // The caption names the file from the sample's folder.
  await expect(sample.locator(".code-file")).toHaveText("MyClass.ts");
  await expect(sample.getByRole("tabpanel")).toHaveCount(1);
  await expect(sample.getByRole("tabpanel")).toContainText("@gqlType");

  // The selected tab is the one in the tab order; the arrow keys move and select.
  await typescript.focus();
  await page.keyboard.press("ArrowRight");
  await expect(graphql).toBeFocused();
  await expect(graphql).toHaveAttribute("aria-selected", "true");
  await expect(graphql).toHaveAttribute("tabindex", "0");
  await expect(typescript).toHaveAttribute("tabindex", "-1");
  await expect(sample.getByRole("tabpanel")).toContainText("type MyClass");
  await expect(sample.locator(".code-file")).toHaveText("generated/schema.graphql");

  await page.keyboard.press("Home");
  await expect(typescript).toBeFocused();
  await expect(typescript).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(graphql).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(typescript).toHaveAttribute("aria-selected", "true");

  // A click selects too.
  await graphql.click();
  await expect(graphql).toHaveAttribute("aria-selected", "true");
});

test("on a phone, a sample shows its shown tab's file on a row under the tabs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/docs/types");
  await hydrated(page);
  const sample = page.locator(".code-sample").first();
  const typescript = sample.getByRole("tab", { name: "TypeScript" });
  const graphql = sample.getByRole("tab", { name: "Generated SDL", exact: true });
  const file = sample.locator(".code-file");
  const copy = sample.getByRole("button", { name: "Copy" });
  const tryIt = sample.getByRole("link", { name: "Try it in the compile playground" });
  await expect(file).toBeVisible();
  await expect(file).toHaveText("MyClass.ts");

  // The tabs and Copy share the first row, 44 px tall; the file's row is under it, compact, with
  // the sample's "Try it" beside it, 44 px to touch.
  const [tab, button, name, link] = await Promise.all(
    [typescript, copy, file, tryIt].map(async (locator) => locator.boundingBox()),
  );
  expect(tab?.height).toBeGreaterThanOrEqual(44);
  expect(button?.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs((tab?.y ?? 0) - (button?.y ?? 1))).toBeLessThanOrEqual(1);
  expect(name?.y).toBeGreaterThanOrEqual((tab?.y ?? 0) + (tab?.height ?? 0) - 1);
  expect(name?.height).toBeLessThanOrEqual(28);
  expect(link?.height).toBeGreaterThanOrEqual(44);
  expect(link?.y).toBeGreaterThanOrEqual((tab?.y ?? 0) + (tab?.height ?? 0) - 1);
  // On the file's row, not a third one: their spans overlap.
  expect(link?.y ?? 0).toBeLessThan((name?.y ?? 0) + (name?.height ?? 0));
  expect(name?.y ?? 0).toBeLessThan((link?.y ?? 0) + (link?.height ?? 0));
  expect((link?.x ?? 0) + (link?.width ?? 0)).toBeLessThanOrEqual(390);

  // It follows the tab.
  await graphql.click();
  await expect(file).toBeVisible();
  await expect(file).toHaveText("generated/schema.graphql");
  await typescript.click();
  await expect(file).toHaveText("MyClass.ts");
});

test("copy buttons copy the code shown, and the page's markdown, from the keyboard", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/types");
  await hydrated(page);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const sample = page.locator(".code-sample").first();
  // By its class: its name changes to "Copied" for a moment.
  const copy = sample.locator(".code-copy");

  await copy.focus();
  await page.keyboard.press("Enter");
  await expect(copy).toHaveText("Copied");
  const typescript = await clipboard();
  expect(typescript).toContain("/** @gqlType */");
  expect(typescript).toContain("class MyClass");
  await expect(page.locator("#announcer")).toHaveText("Copied to the clipboard.");

  await sample.getByRole("tab", { name: "Generated SDL", exact: true }).click();
  await expect(copy).toHaveText("Copy", { timeout: 5000 });
  await copy.focus();
  await page.keyboard.press("Space");
  await expect.poll(clipboard).toContain("type MyClass");

  const markdown = await (await page.request.get("/docs/types.md")).text();
  expect(markdown.startsWith("# Types\n")).toBe(true);
  const copyPage = page.locator(".page-actions button");
  await copyPage.focus();
  await page.keyboard.press("Enter");
  await expect.poll(clipboard).toBe(markdown);

  await expect(page.getByRole("link", { name: "Edit on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/sync/gratos/edit/main/apps/docs/content/types.md",
  );
});

test("a failed fetch of the page's markdown copies nothing, and says so", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/types");
  await hydrated(page);
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  await page.route("**/docs/types.md", (route) => route.abort());
  const copyPage = page.locator(".page-actions button");
  await copyPage.click();
  await expect(copyPage).toHaveText("Copy failed");
  await expect(copyPage).toHaveAttribute("data-copied", "false");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("before");
  await expect(copyPage).toHaveText("Copy page as Markdown", { timeout: 5000 });
});

for (const withItem of [true, false]) {
  const name = withItem
    ? "the page's markdown is written to the clipboard within the click, before it is fetched"
    : "without ClipboardItem, the page's markdown is written once it is fetched";
  test(name, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    // Records each clipboard write as it starts. Safari rejects one started after the click's user
    // gesture, so the write must start before the fetch ends, where ClipboardItem allows it.
    await page.addInitScript((keepItem) => {
      const calls: Array<string> = [];
      Object.assign(window, { clipboardCalls: calls });
      const { write, writeText } = Clipboard.prototype;
      Clipboard.prototype.write = function (this: Clipboard, data: ClipboardItems) {
        calls.push("write");
        return write.call(this, data);
      };
      Clipboard.prototype.writeText = function (this: Clipboard, text: string) {
        calls.push("writeText");
        return writeText.call(this, text);
      };
      if (!keepItem) {
        Reflect.deleteProperty(window, "ClipboardItem");
      }
    }, withItem);
    await page.goto("/docs/types");
    await hydrated(page);
    const markdown = await (await page.request.get("/docs/types.md")).text();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    let requested = false;
    await page.route("**/docs/types.md", async (route) => {
      requested = true;
      await released;
      await route.continue();
    });
    const calls = () =>
      page.evaluate(() =>
        "clipboardCalls" in window && Array.isArray(window.clipboardCalls)
          ? window.clipboardCalls.map(String)
          : [],
      );
    await page.locator(".page-actions button").click();
    await expect.poll(() => requested).toBe(true);
    // The fetch is still held: with ClipboardItem, the write has started all the same.
    await expect.poll(calls).toEqual(withItem ? ["write"] : []);
    release();
    await expect(page.locator(".page-actions button")).toHaveText("Copied");
    expect(await calls()).toEqual(withItem ? ["write"] : ["writeText"]);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(markdown);
  });
}

test("without the clipboard API (a plain-HTTP origin), both copy buttons say Copy failed", async ({
  page,
}) => {
  const errors: Array<string> = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  await page.addInitScript(() => {
    // An insecure origin has no clipboard API.
    Reflect.deleteProperty(Navigator.prototype, "clipboard");
  });
  await page.goto("/docs/types");
  await hydrated(page);
  expect(await page.evaluate(() => "clipboard" in navigator)).toBe(false);

  const copy = page.locator(".code-sample").first().locator(".code-copy");
  await copy.click();
  await expect(copy).toHaveText("Copy failed");
  await expect(copy).toHaveAttribute("data-copied", "false");
  await expect(page.locator("#announcer")).toHaveText("Nothing was copied.");

  const copyPage = page.locator(".page-actions button");
  await copyPage.click();
  await expect(copyPage).toHaveText("Copy failed");
  await expect(copyPage).toHaveAttribute("data-copied", "false");
  expect(errors).toEqual([]);
});

/**
 * The card descriptions a page shows (the pager's and Related pages'), each with whether its line
 * clamp cuts it.
 */
const cardDescriptions = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>('.pager-description, [data-testid="related"] li p'),
    ].map((element) => ({
      text: element.textContent,
      cut: element.scrollHeight > element.clientHeight + 1,
    })),
  );

test.describe("card descriptions read whole", () => {
  // Just past each column breakpoint (896 and 1200 px) the cards are at their narrowest.
  for (const width of [...WIDTHS, 897, 1201]) {
    test(`on /docs/types, and the Docblock tags card shows none, at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/docs/types");
      await hydrated(page);
      await expect(page.getByTestId("related")).toBeVisible();
      const shown = await cardDescriptions(page);
      expect(shown.filter(({ text }) => text.endsWith(":"))).toEqual([]);
      expect(shown.filter(({ cut }) => cut)).toEqual([]);
      // Docblock tags' first sentence (170 characters) is too long for a card.
      const previous = page.locator(".pager-previous");
      await expect(previous.locator(".pager-title")).toHaveText("Docblock tags");
      await expect(previous.locator(".pager-description")).toHaveCount(0);
      await expect(
        page.getByTestId("related").locator("li").filter({ hasText: "Docblock tags" }).locator("p"),
      ).toHaveCount(0);
    });

    test(`on every docs page at ${width} px`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 900 });
      const failures: Array<{ path: string; text: string }> = [];
      for (const slug of navPages(nav)) {
        await page.goto(`/docs/${slug}`);
        await expect(page.getByTestId("related")).toBeVisible();
        for (const { text, cut } of await cardDescriptions(page)) {
          if (cut || text.endsWith(":")) {
            failures.push({ path: `/docs/${slug}`, text });
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }
});

test("the header marks Docs on every docs page", async ({ page }) => {
  await page.goto("/docs/types");
  await hydrated(page);
  const site = page.getByRole("navigation", { name: "Site" });
  await expect(site.getByRole("link", { name: "Docs" })).toHaveClass(/active/);
  await expect(site.getByRole("link", { name: "Changelog" })).not.toHaveClass(/active/);
});

test("the sidebar's groups: the current page's open, the others opened from the keyboard", async ({
  page,
}) => {
  await page.goto("/docs/types");
  await hydrated(page);
  const sidebar = page.getByRole("navigation", { name: "Documentation" });
  const group = (title: string) =>
    sidebar.locator("details").filter({ has: page.locator("summary", { hasText: title }) });
  await expect(group("Docblock tags")).toHaveAttribute("open", "");
  await expect(sidebar.getByRole("link", { name: "Types", exact: true })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Types", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(group("Relay")).not.toHaveAttribute("open");
  await expect(sidebar.locator('a[href="/docs/relay"]')).toBeHidden();

  // A group's heading is a summary: Enter opens and closes it.
  const relay = group("Relay").locator("summary");
  await relay.focus();
  await page.keyboard.press("Enter");
  await expect(group("Relay")).toHaveAttribute("open", "");
  await expect(sidebar.locator('a[href="/docs/relay"]')).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(sidebar.locator('a[href="/docs/relay"]')).toBeHidden();

  // The current page's link is scrolled into view within the sidebar.
  await page.goto("/docs/directive-annotations");
  await hydrated(page);
  await expect(sidebar.getByRole("link", { name: "Directive annotations" })).toBeInViewport();
});

test("the current page's group opens on every navigation, even after the reader closed it", async ({
  page,
}) => {
  const sidebar = page.getByRole("navigation", { name: "Documentation" });
  const docblockTags = sidebar
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: "Docblock tags" }) });

  // A trailing slash matches as NavLink matches it.
  await page.goto("/docs/types/");
  await hydrated(page);
  await expect(page.getByTestId("title")).toHaveText("Types");
  await expect(docblockTags).toHaveAttribute("open", "");
  await expect(sidebar.getByRole("link", { name: "Types", exact: true })).toBeVisible();

  // Closed by the reader, the group opens again when Next leads to another of its pages.
  await page.goto("/docs/types");
  await hydrated(page);
  await docblockTags.locator("summary").click();
  await expect(docblockTags).not.toHaveAttribute("open");
  await page.getByRole("link", { name: /^Next/ }).click();
  await expect(page.getByTestId("title")).toHaveText("Fields");
  await expect(docblockTags).toHaveAttribute("open", "");
  const fields = sidebar.getByRole("link", { name: "Fields", exact: true });
  await expect(fields).toHaveAttribute("aria-current", "page");
  await expect(fields).toBeInViewport();
});

test("On this page marks nothing until the first heading is reached", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs/types");
  await hydrated(page);
  const toc = page.locator(".docs-toc").getByRole("navigation", { name: "On this page" });
  await expect(toc).toBeVisible();
  await expect(toc.locator("a[aria-current]")).toHaveCount(0);
  // The heading just under the header.
  await page.evaluate(() => {
    const top = document.getElementById("renaming-types")?.getBoundingClientRect().top ?? 0;
    window.scrollBy(0, top - 80);
  });
  await expect(toc.locator('a[aria-current="location"]')).toHaveAttribute(
    "href",
    "#renaming-types",
  );
});

test("below the wide breakpoint, On this page is a row under the title", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto("/docs/types");
  await hydrated(page);
  await expect(page.locator(".docs-toc")).toBeHidden();
  const row = page.locator(".page-header details");
  const summary = row.locator("summary");
  await expect(summary).toHaveText("On this page");
  const toc = row.getByRole("navigation", { name: "On this page" });
  await expect(toc).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(toc).toBeVisible();
  await toc.getByRole("link", { name: "Type aliases" }).click();
  await expect(page).toHaveURL(/\/docs\/types#type-aliases$/);
});

test("skip to content moves focus past the header", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
  // The next Tab starts inside the content, not in the header or the sidebar.
  await page.keyboard.press("Tab");
  const inContent = await page.evaluate(
    () => document.getElementById("content")?.contains(document.activeElement) ?? false,
  );
  expect(inContent).toBe(true);
});

test.describe("the mobile drawer", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("opens, traps focus, closes on Escape and on navigation", async ({ page }) => {
    await page.goto("/docs/getting-started");
    await hydrated(page);
    // The sidebar is the drawer's below the breakpoint.
    await expect(page.locator(".docs-sidebar")).toBeHidden();
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    await expect(menu).toHaveAttribute("aria-expanded", "false");

    await menu.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await expect(drawer.getByRole("navigation", { name: "Documentation" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Changelog" }).first()).toBeVisible();

    // Focus stays inside: forwards past the last control, and backwards past the first.
    const inside = () =>
      page.evaluate(
        () => document.getElementById("drawer")?.contains(document.activeElement) ?? false,
      );
    expect(await inside()).toBe(true);
    const controls = await drawer.locator("a[href], button").count();
    for (let step = 0; step < controls + 3; step += 1) {
      await page.keyboard.press("Tab");
      expect(await inside()).toBe(true);
    }
    for (let step = 0; step < controls + 3; step += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await inside()).toBe(true);
    }

    // Escape closes it, and focus returns to the menu button.
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeFocused();

    // Its groups are the sidebar's: the current page's is open, another opens on a tap. A link
    // in it navigates, and the drawer closes.
    await menu.click();
    await expect(drawer).toBeVisible();
    // A group's first page with the group's own title is its "Overview", and the current one.
    const overview = drawer.getByRole("link", { name: "Overview", exact: true });
    await expect(overview).toBeVisible();
    await expect(overview).toHaveAttribute("href", "/docs/getting-started");
    await expect(overview).toHaveClass(/active/);
    await expect(drawer.getByRole("link", { name: "Getting started", exact: true })).toHaveCount(0);
    await expect(drawer.getByRole("link", { name: "Types", exact: true })).toBeHidden();
    await drawer
      .locator("summary")
      .filter({ hasText: /^Docblock tags$/ })
      .click();
    await drawer.getByRole("link", { name: "Types", exact: true }).click();
    await expect(page.getByTestId("title")).toHaveText("Types");
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/docs\/types$/);
  });

  test("a control focused backwards is never under its sticky header", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 440 });
    await page.goto("/docs/getting-started");
    await hydrated(page);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    // The gap between the focused control's top and the header's bottom; the header's own
    // controls count as clear.
    const clearance = () =>
      page.evaluate(() => {
        const focused = document.activeElement;
        const header = document.querySelector(".drawer-header");
        if (focused === null || header === null || header.contains(focused)) {
          return 0;
        }
        return focused.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
      });
    const controls = await drawer.locator("a[href], button, summary").count();
    for (let step = 0; step < controls + 2; step += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await clearance()).toBeGreaterThanOrEqual(0);
    }
  });

  test("its close button closes it", async ({ page }) => {
    await page.goto("/");
    await hydrated(page);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer.getByRole("navigation", { name: "Site (menu)" })).toBeVisible();
    await drawer.getByRole("button", { name: "Close the menu" }).click();
    await expect(drawer).toBeHidden();
  });
});
