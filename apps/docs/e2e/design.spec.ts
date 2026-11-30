// The browser half of D5's "Done when" (docs/plan.html), against a running site (DOCS_URL; the
// production container in CI):
//
// - axe reports no serious or critical violation on the home page, a docs page with samples and
//   callouts (Docblock tags › Types), the changelog and /license, in light and dark, at 1440 and
//   390 px;
// - the keyboard works: the theme control, a sample's tabs, the copy buttons, the mobile drawer
//   (open, focus trap, Escape, close on navigation) and the skip link;
// - no flash: with dark stored, no frame before or after the first paint is light, and the
//   hydration warns about nothing.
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

const AXE_PAGES = ["/", "/docs/types", "/changelog", "/license"] as const;
const WIDTHS = [1440, 390] as const;

test.describe("axe: no serious or critical violation", () => {
  for (const path of AXE_PAGES) {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        test(`${path}, ${theme}, ${width} px`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await storeTheme(page, theme);
          await page.goto(path);
          await hydrated(page);
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          const results = await new AxeBuilder({ page }).analyze();
          const serious = results.violations
            .filter(
              (violation) => violation.impact === "serious" || violation.impact === "critical",
            )
            .map((violation) => ({
              id: violation.id,
              impact: violation.impact,
              nodes: violation.nodes.map((node) => node.target.join(" ")).slice(0, 5),
            }));
          expect(serious).toEqual([]);
        });
      }
    }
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
  const graphql = sample.getByRole("tab", { name: /GraphQL/ });
  await expect(typescript).toHaveAttribute("aria-selected", "true");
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
  await expect(sample.locator(".code-file")).toHaveText(/generated\/schema\.graphql$/);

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

  await sample.getByRole("tab", { name: /GraphQL/ }).click();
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

    // A link in it navigates, and the drawer closes.
    await menu.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("link", { name: "Types", exact: true }).click();
    await expect(page.getByTestId("title")).toHaveText("Types");
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/docs\/types$/);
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
