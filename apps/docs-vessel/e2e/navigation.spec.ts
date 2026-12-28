// What only this app's navigation can get wrong (lib/navigate.ts): Vessel asks the server for each
// page, so a navigation has a second answer to wait for, which a newer one must win over; Vessel
// mounts the sidebar again with each page; and a fragment's Back must not load the page.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();
const title = (page: Page) => page.getByTestId("title");
const sidebarLink = (page: Page, slug: string) =>
  page.locator(`.docs-sidebar a[href="/docs/${slug}"]`);

/** Every heading the page shows, from now on. */
const watchTitles = (page: Page) =>
  page.evaluate(() => {
    const seen: Array<string> = [];
    Object.assign(window, { titlesSeen: seen });
    new MutationObserver(() => {
      seen.push(document.querySelector("[data-testid=title]")?.textContent ?? "");
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
const titlesSeen = (page: Page) =>
  page.evaluate(() =>
    "titlesSeen" in window && Array.isArray(window.titlesSeen)
      ? window.titlesSeen.filter((entry: unknown) => typeof entry === "string")
      : [],
  );

/** Holds each request `held` picks until release(). */
const hold = async (page: Page, held: (url: URL, vessel: boolean) => boolean) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const waiting = { count: 0 };
  await page.route("**/*", async (route) => {
    const request = route.request();
    const vessel = request.headers()["accept"]?.includes("application/vnd.vessel+json") === true;
    if (held(new URL(request.url()), vessel)) {
      waiting.count += 1;
      await promise;
    }
    // The page may have cancelled it meanwhile.
    await route.continue().catch(() => undefined);
  });
  return { release: resolve, waiting };
};

/** Opens a page of the group the sidebar shows, and waits until all of it is in the store. */
const open = async (page: Page, slug: string, name: string) => {
  await sidebarLink(page, slug).click();
  await expect(title(page)).toHaveText(name);
  await expect(page.getByTestId("related")).toBeVisible();
};

test("a click takes over from a navigation Vessel has started", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/docs/cli",
  );
  await watchTitles(page);
  await sidebarLink(page, "cli").click();
  await expect.poll(() => waiting.count).toBe(1);
  await sidebarLink(page, "configuration").click();
  release();
  await expect(title(page)).toHaveText("Configuration");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await titlesSeen(page)).not.toContain("CLI");
});

test("Back takes over from a navigation Vessel has started", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await open(page, "configuration", "Configuration");
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/docs/cli",
  );
  await watchTitles(page);
  await sidebarLink(page, "cli").click();
  await expect.poll(() => waiting.count).toBe(1);
  await page.goBack();
  release();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(title(page)).toHaveText("Getting started");
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText("Getting started");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  expect(await titlesSeen(page)).not.toContain("CLI");
});

test("a click takes over from a Back Vessel has started", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await open(page, "configuration", "Configuration");
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/docs/getting-started",
  );
  await watchTitles(page);
  await page.goBack();
  await expect.poll(() => waiting.count).toBe(1);
  await expect(title(page)).toHaveText("Configuration");
  await open(page, "cli", "CLI");
  release();
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText("CLI");
  await expect(page).toHaveURL(/\/docs\/cli$/);
  expect(await titlesSeen(page)).not.toContain("Getting started");
});

test("Back to a page that must load again keeps the page on screen until it has", async ({
  page,
}) => {
  // A server error in place of the first page's answer: Relay's store has nothing to go back to.
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await page.route("**/graphql", (route) => route.fulfill({ status: 500, body: "{}" }));
  await sidebarLink(page, "configuration").click();
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  // The site's own error page, inside its header.
  await expect(page.getByRole("navigation", { name: "Site" })).toBeVisible();
  await page.unroute("**/graphql");
  await page.goBack();
  await expect(title(page)).toHaveText("Getting started");
  const { release, waiting } = await hold(page, (url) => url.pathname === "/graphql");
  await page.goForward();
  await expect.poll(() => waiting.count).toBe(1);
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(title(page)).toHaveText("Getting started");
  release();
  await expect(title(page)).toHaveText("Configuration");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});

test("Back across a fragment scrolls, and loads nothing", async ({ page }) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  const requests: Array<string> = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.locator('.docs-toc a[href="#connections"]').click();
  await expect(page).toHaveURL(/#connections$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page.goBack();
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(10);
  await page.goForward();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
});

test("the sidebar keeps its open groups and its place", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const sidebar = page.locator(".docs-sidebar");
  await sidebar
    .locator("summary")
    .filter({ hasText: /^Relay$/ })
    .click();
  await sidebarLink(page, "configuration").scrollIntoViewIfNeeded();
  await sidebar.evaluate((aside) => {
    aside.scrollTop = 40;
  });
  await open(page, "configuration", "Configuration");
  await expect(sidebar.locator("details").filter({ hasText: "Relay" }).first()).toHaveAttribute(
    "open",
  );
  expect(await sidebar.evaluate((aside) => aside.scrollTop)).toBe(40);
});

test("a page that does not exist is a 404, with the site around it", async ({ page }) => {
  const response = await page.goto("/docs/no-such-page");
  expect(response?.status()).toBe(404);
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the home page" }).click();
  await expect(page.locator("#hero-title")).toBeVisible();
});
