// What only this app's navigation can get wrong (lib/navigate.ts): Vessel asks the server for each
// page, so a navigation has a second answer to wait for, which a newer one must win over; Vessel
// mounts the sidebar again with each page; and a fragment's Back must not load the page. And what
// a first visit loads, where this app differs from the site's own host.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { gateGraphql } from "../../docs/e2e/gateGraphql.ts";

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

/**
 * Acts once, as Vessel hands React the next page and before that page is on screen: clicks the
 * sidebar's or the contents' link to `href`, or goes back and leaves the browser time to do it.
 */
const asReactGetsThePage = (page: Page, href: string | undefined) =>
  page.evaluate((link) => {
    const root = document.getElementById("bless");
    const observer = new MutationObserver(() => {
      if (root?.hasAttribute("aria-busy") !== false) {
        return;
      }
      observer.disconnect();
      if (link !== undefined) {
        document
          .querySelector<HTMLElement>(`:is(.docs-sidebar, .docs-toc) a[href="${link}"]`)
          ?.click();
        return;
      }
      history.back();
      const until = performance.now() + 50;
      while (performance.now() < until) {
        // React waits.
      }
    });
    if (root !== null) {
      observer.observe(root, { attributeFilter: ["aria-busy"] });
    }
  }, href);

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

test("Back returns to where the reader was, not to the address's fragment", async ({ page }) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  await page.locator('.docs-toc a[href="#connections"]').click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  await page.evaluate(() => {
    window.scrollTo({ top: 400, behavior: "instant" });
  });
  await page.waitForTimeout(100);
  // A link in view: Playwright scrolls to reach any other.
  await sidebarLink(page, "relay-ssr").click();
  await expect(title(page)).toHaveText("Server rendering");
  await page.goBack();
  await expect(title(page)).toHaveText("Relay");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(400);
});

test("a link to the page on screen adds no history entry", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await open(page, "cli", "CLI");
  await sidebarLink(page, "cli").click();
  await page.goBack();
  await expect(title(page)).toHaveText("Getting started");
});

test("a link to the page on screen ends a navigation whose code is late", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const { promise, resolve } = Promise.withResolvers<void>();
  const held: Array<string> = [];
  await page.route("**/_bless/*.js", async (route) => {
    held.push(route.request().url());
    await promise;
    await route.abort();
  });
  await page.getByRole("link", { name: "Gratos", exact: true }).first().click();
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await sidebarLink(page, "getting-started").click();
  resolve();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(title(page)).toHaveText("Getting started");
});

test("searching for the section on screen scrolls to it", async ({ page }) => {
  await page.goto("/docs/relay#connections");
  await hydrated(page);
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("connections");
  await page.locator('[role=option][data-query="connections"]').first().click();
  await expect(page).toHaveURL(/\/docs\/relay#connections$/);
  await expect(page.locator("#connections")).toBeInViewport();
});

test("a failed page tried again keeps its history entry", async ({ page }) => {
  await page.goto("/docs/cli");
  await hydrated(page);
  await page.route("**/graphql", (route) => route.fulfill({ status: 500, body: "{}" }));
  const docs = page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Docs" });
  await docs.click();
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  await page.unroute("**/graphql");
  await docs.click();
  await expect(title(page)).toHaveText("Getting started");
  await page.goBack();
  await expect(title(page)).toHaveText("CLI");
});

test("the site's error page shows when Vessel's own request fails", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await page.route("**/docs/cli", (route) => route.fulfill({ status: 503, body: "Busy" }));
  await sidebarLink(page, "cli").click();
  await expect(page.locator("#content h1")).toHaveText("Something went wrong");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});

test("Back finds the reader's place after a reload too", async ({ page }) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  await page.locator('.docs-toc a[href="#connections"]').click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  await page.evaluate(() => {
    window.scrollTo({ top: 400, behavior: "instant" });
  });
  await page.waitForTimeout(100);
  await sidebarLink(page, "relay-ssr").click();
  await expect(title(page)).toHaveText("Server rendering");
  await page.reload();
  await hydrated(page);
  await page.goBack();
  await expect(title(page)).toHaveText("Relay");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(400);
});

test("a click as the last page is drawn has its own progress bar, and that page its query", async ({
  page,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/docs/configuration",
  );
  const gate = await gateGraphql(page);
  try {
    await asReactGetsThePage(page, "/docs/configuration");
    await sidebarLink(page, "cli").click();
    // The page's own part; its deferred one stays held.
    await gate.next();
    await expect(title(page)).toHaveText("CLI");
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect.poll(gate.requests).toBe(2);
    await gate.next();
    await expect.poll(() => waiting.count).toBe(1);
    await expect(page.getByTestId("related-pending")).toBeVisible();
    await expect(page.getByRole("progressbar")).toBeVisible();
    release();
    await expect(title(page)).toHaveText("Configuration");
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    expect(gate.requests()).toBe(2);
  } finally {
    release();
    await gate.close();
  }
  await page.goBack();
  await expect(title(page)).toHaveText("CLI");
});

test("Back and Forward across a fragment keep a place at the top", async ({ page }) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  const top = () => page.evaluate(() => window.scrollY);
  await page.locator('.docs-toc a[href="#connections"]').click();
  await expect.poll(top).toBeGreaterThan(1000);
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  // The scroll event comes with the next frame.
  await page.waitForTimeout(100);
  expect(await top()).toBe(0);
  for (let turn = 0; turn < 3; turn++) {
    await page.goBack();
    await expect(page).toHaveURL(/\/docs\/relay$/);
    await page.goForward();
    await expect(page).toHaveURL(/#connections$/);
    await page.waitForTimeout(100);
    expect(await top()).toBe(0);
  }
});

test("a sidebar group opened while a page loads stays open", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/docs/cli",
  );
  await sidebarLink(page, "cli").click();
  await expect.poll(() => waiting.count).toBe(1);
  await page.locator(".docs-sidebar summary", { hasText: "Relay" }).click();
  await expect(sidebarLink(page, "relay")).toBeVisible();
  release();
  await expect(title(page)).toHaveText("CLI");
  await expect(sidebarLink(page, "relay")).toBeVisible();
});

test("a percent-encoded address is the same page, Back included", async ({ page }) => {
  await page.goto("/docs/%72elay");
  await hydrated(page);
  await expect(title(page)).toHaveText("Relay");
  await page.getByRole("link", { name: "Gratos", exact: true }).first().click();
  await expect(page.locator("#hero-title")).toBeVisible();
  await page.goBack();
  await expect(title(page)).toHaveText("Relay");
});

test("a click that cancels a navigation and cannot load its page leaves no progress bar", async ({
  page,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  // This build has reloaded once already, so the guard shows its notice (apps/docs/app/reload.ts).
  await page.evaluate(() => {
    const state: unknown = JSON.parse(document.getElementById("__bless")?.textContent ?? "{}");
    const build =
      typeof state === "object" && state !== null && "build" in state ? state.build : undefined;
    sessionStorage.setItem("gratos-docs-reloaded-build", JSON.stringify([build]));
  });
  const { release, waiting } = await hold(page, (_url, vessel) => vessel);
  await sidebarLink(page, "cli").click();
  await expect.poll(() => waiting.count).toBe(1);
  // Home's code, which this page has not loaded, is gone.
  await page.route("**/_bless/*.js", (route) => route.abort());
  await page.getByRole("link", { name: "Gratos", exact: true }).first().click();
  await expect(page.getByTestId("stale-build")).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(title(page)).toHaveText("Getting started");
  release();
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

test("the search form navigates, and each search has its history entry", async ({ page }) => {
  await page.goto("/search?q=relay");
  await hydrated(page);
  const documents: Array<string> = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest()) {
      documents.push(request.url());
    }
  });
  const field = page.locator("#search-page-query");
  await field.fill("effect & schema");
  await field.press("Enter");
  await expect(title(page)).toHaveText("Results for “effect & schema”");
  await expect(page).toHaveURL(/\/search\?q=effect\+%26\+schema$/);
  await expect(field).toHaveValue("effect & schema");
  await page.goBack();
  await expect(title(page)).toHaveText("Results for “relay”");
  await expect(field).toHaveValue("relay");
  expect(documents).toEqual([]);
});

test("Back as the next results are drawn shows the last ones", async ({ page }) => {
  await page.goto("/search?q=relay");
  await hydrated(page);
  const count = await page.getByTestId("search-count").textContent();
  await asReactGetsThePage(page, undefined);
  await page.locator("#search-page-query").fill("schema");
  await page.locator("#search-page-query").press("Enter");
  await expect(page).toHaveURL(/q=relay$/);
  await expect(title(page)).toHaveText("Results for “relay”");
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText("Results for “relay”");
  await expect(page.getByTestId("search-count")).toHaveText(count ?? "");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.goForward();
  await expect(title(page)).toHaveText("Results for “schema”");
});

test("a very long search is cut, not refused", async ({ page }) => {
  await page.goto("/search");
  await hydrated(page);
  await page.locator("#search-page-query").fill("🎉".repeat(800));
  await page.locator("#search-page-query").press("Enter");
  await expect(title(page)).toHaveText(`Results for “${"🎉".repeat(100)}”`);
});

test("a section's link means the page on screen, while a Back waits", async ({ page }) => {
  await page.goto("/search?q=connections");
  await hydrated(page);
  await page.locator('.search-results a[href="/docs/relay#connections"]').click();
  await expect(title(page)).toHaveText("Relay");
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/search" && url.searchParams.get("q") !== "schema",
  );
  await page.goBack();
  await expect.poll(() => waiting.count).toBe(1);
  // The page is there already: nothing loads for a place on it.
  const loaded: Array<string> = [];
  page.on("request", (request) => {
    loaded.push(request.url());
  });
  await page.locator('.docs-toc a[href="#a-node-interface"]').click();
  await expect(page).toHaveURL(/\/docs\/relay#a-node-interface$/);
  release();
  await page.waitForTimeout(200);
  expect(loaded).toEqual([]);
  await expect(page).toHaveURL(/\/docs\/relay#a-node-interface$/);
  await expect(title(page)).toHaveText("Relay");
  await expect(page.locator("#a-node-interface")).toBeInViewport();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.goBack();
  await expect(title(page)).toHaveText("Results for “connections”");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});

test("a section's link clicked before the page hydrates loads nothing", async ({ page }) => {
  // Clicked as this app starts to listen (lib/navigate.ts), before React has the page.
  await page.addInitScript(() => {
    const target: EventTarget = window;
    const listen = target.addEventListener.bind(target);
    let clicked = false;
    target.addEventListener = (type, ...rest) => {
      listen(type, ...rest);
      if (type === "popstate" && !clicked) {
        clicked = true;
        setTimeout(() => {
          Object.assign(window, { early: document.documentElement.dataset["hydrated"] !== "true" });
          document.querySelector<HTMLElement>('.docs-toc a[href="#connections"]')?.click();
        });
      }
    };
  });
  const loaded: Array<string> = [];
  page.on("request", (request) => {
    // Vessel's list of routes aside, which every document fetches.
    if (request.resourceType() === "fetch" && !request.url().includes("/_bless/routes-")) {
      loaded.push(request.url());
    }
  });
  await page.goto("/docs/relay");
  await hydrated(page);
  await expect(page).toHaveURL(/\/docs\/relay#connections$/);
  expect(await page.evaluate(() => "early" in window && window.early)).toBe(true);
  await page.waitForTimeout(200);
  expect(loaded).toEqual([]);
  await sidebarLink(page, "relay-ssr").click();
  await expect(page).toHaveURL(/\/docs\/relay-ssr$/);
  await expect(title(page)).not.toHaveText("Relay");
  await page.locator(".docs-toc a").nth(1).click();
  await expect(page).toHaveURL(/\/docs\/relay-ssr#./);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});

test("Back opens an entry Vessel knows nothing of", async ({ page }) => {
  await page.goto("/search?q=relay");
  await hydrated(page);
  // As the browser leaves an entry it made itself.
  await page.evaluate(() => {
    history.replaceState(null, "");
  });
  await page.locator("#search-page-query").fill("schema");
  await page.locator("#search-page-query").press("Enter");
  await expect(title(page)).toHaveText("Results for “schema”");
  await page.goBack();
  await expect(title(page)).toHaveText("Results for “relay”");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});

test("a failed search shows the site's error page, and Back works", async ({ page }) => {
  await page.goto("/search?q=relay");
  await hydrated(page);
  await page.route("**/graphql", (route) =>
    route.fulfill({ status: 200, json: { data: { search: null }, errors: [{ message: "No" }] } }),
  );
  await page.locator("#search-page-query").fill("effect");
  await page.locator("#search-page-query").press("Enter");
  await expect(page.locator("#content h1")).toHaveText("Something went wrong");
  await page.goBack();
  await expect(title(page)).toHaveText("Results for “relay”");
});

test("the licence loads nothing over /graphql", async ({ page }) => {
  await page.goto("/docs/cli");
  await hydrated(page);
  const requests: Array<string> = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.getByRole("contentinfo").getByRole("link", { name: "MIT License" }).click();
  await expect(page.getByTestId("grats-license")).toContainText("Permission is hereby granted");
  expect(requests).not.toContain("/graphql");
  await page.goBack();
  await expect(title(page)).toHaveText("CLI");
});

test("a page that does not exist is a 404, with the site around it", async ({ page }) => {
  const response = await page.goto("/docs/no-such-page");
  expect(response?.status()).toBe(404);
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the home page" }).click();
  await expect(page.locator("#hero-title")).toBeVisible();
});

test("a fragment's playground editor writes nothing on the page Back is loading", async ({
  page,
}) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  await page.locator(".site-nav").getByRole("link", { name: "Compile" }).click();
  await expect(page).toHaveURL(/\/compile$/);
  await page.evaluate(() => {
    location.hash = "content";
  });
  await expect(page).toHaveURL(/#content$/);
  const editor = page.getByRole("textbox", { name: "models.ts" });
  await expect(editor).toBeVisible();
  const { release, waiting } = await hold(
    page,
    (url, vessel) => vessel && url.pathname === "/docs/relay",
  );
  await page.evaluate(() => {
    history.go(-2);
  });
  await expect.poll(() => waiting.count).toBe(1);
  await editor.fill("// late");
  // Past the editor's debounce.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/docs\/relay$/);
  release();
  await expect(title(page)).toHaveText("Relay");
  await expect(page).toHaveURL(/\/docs\/relay$/);
});

test("a section's link clicked as the next page is drawn opens it on its own page", async ({
  page,
}) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  await asReactGetsThePage(page, "#a-node-interface");
  await sidebarLink(page, "relay-ssr").click();
  await expect(page).toHaveURL(/\/docs\/relay#a-node-interface$/);
  await expect(title(page)).toHaveText("Relay");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});

for (const [from, what] of [
  ["/docs/relay", "a page"],
  ["/docs/no-such-page", "a 404"],
] as const) {
  test(`${what} whose address changed before it loaded is the address's`, async ({ page }) => {
    // As Forward does, to an entry of the document Back is still loading.
    await page.addInitScript(() => {
      if (sessionStorage.getItem("moved") === null) {
        sessionStorage.setItem("moved", "");
        history.replaceState(null, "", "/changelog");
      }
    });
    await page.goto(from);
    await expect(title(page)).toHaveText("Changelog");
    await hydrated(page);
    await expect(page).toHaveURL(/\/changelog$/);
  });
}

test("Back again as Back's playground is drawn shows its own entry's code", async ({ page }) => {
  await page.goto("/compile");
  await hydrated(page);
  const editor = page.getByRole("textbox", { name: "models.ts" });
  const example = await editor.inputValue();
  await page.evaluate(() => {
    location.hash = `code=${btoa("// pasted")}`;
  });
  await expect(editor).toHaveValue("// pasted");
  const keys = () =>
    page.evaluate(() => {
      const state: unknown = history.state;
      return typeof state === "object" && state !== null && "key" in state ? state.key : undefined;
    });
  const pasted = await keys();
  await page.getByRole("link", { name: "Getting started" }).first().click();
  await expect(title(page)).toHaveText("Getting started");
  await asReactGetsThePage(page, undefined);
  await page.goBack();
  await expect(page).toHaveURL(/\/compile$/);
  await expect(editor).toHaveValue(example);
  expect(await keys()).not.toBe(pasted);
  await page.goForward();
  await expect(page).toHaveURL(/#code=/);
  await expect(editor).toHaveValue("// pasted");
  expect(await keys()).toBe(pasted);
});

test("the pages work on a plain address, where the browser has no randomUUID", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined });
  });
  await page.goto("/compile");
  await hydrated(page);
  await page.getByRole("link", { name: "An enum" }).click();
  await expect(page).toHaveURL(/example=enum$/);
});

test("Forward before the page's code has loaded loads the page it goes to", async ({ page }) => {
  await page.goto("/compile?example=enum");
  await hydrated(page);
  /** The page's own code, last of what Vessel loads before it hydrates or hears a popstate. */
  const code = await page.evaluate(
    () =>
      /"modules":\[[^\]]*"([^"]+)"\]/.exec(
        document.getElementById("__bless")?.textContent ?? "",
      )?.[1] ?? "",
  );
  expect(code).toMatch(/^\/_bless\/.*\.js$/);
  await page.getByRole("link", { name: "Getting started" }).first().click();
  await expect(title(page)).toHaveText("Getting started");
  await page.goto("/license");
  await hydrated(page);
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  let asked = false;
  await page.route(`**${code}`, async (route) => {
    asked = true;
    await held;
    await route.continue().catch(() => undefined);
  });
  await page.evaluate(() => {
    history.go(-2);
  });
  await expect(page).toHaveURL(/example=enum$/);
  await expect.poll(() => asked).toBe(true);
  // This app listens already.
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    history.forward();
  });
  await expect(page).toHaveURL(/getting-started$/);
  // Long enough for its query to answer.
  await page.waitForTimeout(500);
  release();
  await expect(title(page)).toHaveText("Getting started");
  await hydrated(page);
  await expect(page.locator("#compile-source")).toHaveCount(0);
  await expect(page).toHaveURL(/getting-started$/);
});

test("Forward twice, before and after an older page's code has loaded, never edits the entry", async ({
  page,
}) => {
  await page.goto("/compile?example=enum");
  await hydrated(page);
  await page.getByRole("link", { name: "Getting started" }).first().click();
  await expect(title(page)).toHaveText("Getting started");
  await page.locator('.docs-toc a[href="#install"]').click();
  await expect(page).toHaveURL(/#install$/);
  await page.goto("/license");
  await hydrated(page);
  // The scripts of the compile page, then the document that loads in its place.
  const scripts = Promise.withResolvers<void>();
  const documents = Promise.withResolvers<void>();
  await page.route(/\/_bless\/app-[^/]*\.js$/, async (route) => {
    await scripts.promise;
    await route.continue().catch(() => undefined);
  });
  await page.route("**/docs/getting-started", async (route) => {
    await documents.promise;
    await route.continue().catch(() => undefined);
  });
  const asked = page.waitForRequest(/\/_bless\/app-[^/]*\.js$/);
  await page.evaluate(() => {
    history.go(-3);
  });
  await asked;
  await expect(page).toHaveURL(/example=enum$/);
  await page.evaluate(() => {
    history.forward();
  });
  await expect(page).toHaveURL(/getting-started$/);
  // From in the page: Playwright waits for the document to come. Once the compile page is on screen,
  // Forward again, then typing in its editor.
  await page.evaluate(() => {
    setTimeout(() => {
      history.forward();
    }, 500);
    setTimeout(() => {
      const field = document.querySelector<HTMLTextAreaElement>("#compile-source");
      if (field !== null) {
        field.focus();
        field.value += "// late";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }, 800);
  });
  scripts.resolve();
  await page.waitForTimeout(1500);
  documents.resolve();
  await expect(title(page)).toHaveText("Getting started");
  await expect(page).toHaveURL(/getting-started#install$/);
});

/**
 * Back to the compile page's document, then Forward to another's before it has loaded: the
 * browser shows the first while it loads the second, whose requests wait for release(). By then
 * Playwright waits too, so `act` runs from in the page, once the compile page is on screen:
 * clicks a link, or says the browser kept the page and shows it again.
 */
const onTheWayOut = async (page: Page, act: "click" | "kept") => {
  await page.goto("/compile?example=enum");
  await hydrated(page);
  await page.getByRole("link", { name: "Getting started" }).first().click();
  await expect(title(page)).toHaveText("Getting started");
  await page.goto("/license");
  await hydrated(page);
  const scripts = Promise.withResolvers<void>();
  await page.route(/\/_bless\/app-[^/]*\.js$/, async (route) => {
    await scripts.promise;
    await route.continue().catch(() => undefined);
  });
  const requested = { count: 0 };
  const documents = Promise.withResolvers<void>();
  const leaving = Promise.withResolvers<void>();
  await page.route("**/docs/getting-started", async (route) => {
    requested.count += 1;
    leaving.resolve();
    await documents.promise;
    await route.continue().catch(() => undefined);
  });
  // Tells the page that its next document has been asked for.
  await page.route("**/__leaving", async (route) => {
    await leaving.promise;
    await route.fulfill({ status: 204 });
  });
  const acted = page.waitForEvent("console", (message) => message.text().startsWith("acted"));
  const asked = page.waitForRequest(/\/_bless\/app-[^/]*\.js$/);
  await page.evaluate(() => {
    history.go(-2);
  });
  await asked;
  await page.evaluate((what) => {
    history.forward();
    void fetch("/__leaving").then(() => {
      const onScreen = document.querySelector("#compile-source") !== null;
      // oxlint-disable-next-line no-console -- What tells the test, which cannot ask the page.
      console.log(`acted ${onScreen ? "on the compile page" : "elsewhere"}`);
      if (what === "click") {
        document.querySelector<HTMLElement>('a[href="/changelog"]')?.click();
      } else {
        // What it was loading ended when the browser put it away.
        window.stop();
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      }
    });
  }, act);
  scripts.resolve();
  expect((await acted).text()).toBe("acted on the compile page");
  return { requested, release: documents.resolve };
};

test("a link clicked while another document loads in the page's place wins", async ({ page }) => {
  const { release } = await onTheWayOut(page, "click");
  await expect(page).toHaveURL(/\/changelog$/);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/changelog$/);
  // The entry the reader was going to is still there.
  await page.goBack();
  await expect(title(page)).toHaveText("Getting started");
});

test("a page the browser kept while it was on its way out loads its address's again", async ({
  page,
}) => {
  // Playwright's browser keeps no page: this is the event of one that does.
  const { requested, release } = await onTheWayOut(page, "kept");
  await expect.poll(() => requested.count).toBe(2);
  release();
  await expect(title(page)).toHaveText("Getting started");
  await expect(page.locator("#compile-source")).toHaveCount(0);
});

test("a page's query and Vessel's own request are on their way together", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const scripts: Array<string> = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") {
      scripts.push(request.url());
    }
  });
  const queries = await hold(page, (url) => url.pathname === "/graphql");
  const answered = page.waitForResponse("**/docs/cli");
  await sidebarLink(page, "cli").click();
  await expect.poll(() => queries.waiting.count).toBe(1);
  await answered;
  // Vessel has its answer, and the reader keeps the page until the query has.
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveText("Getting started");
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(page.getByRole("progressbar")).toBeVisible();
  queries.release();
  await expect(title(page)).toHaveText("CLI");
  await expect(page).toHaveURL(/\/docs\/cli$/);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  // The page's code came with the document.
  expect(scripts).toEqual([]);
});

test("a first visit preloads its two fonts, and loads each font once", async ({ page }) => {
  const fonts: Array<string> = [];
  page.on("request", (request) => {
    if (request.resourceType() === "font") {
      fonts.push(new URL(request.url()).pathname);
    }
  });
  await page.goto("/", { waitUntil: "networkidle" });
  const preloaded = await page.evaluate(() =>
    [...document.querySelectorAll('link[rel="preload"][as="font"]')].map((link) =>
      link.getAttribute("href"),
    ),
  );
  expect(preloaded).toHaveLength(2);
  expect(new Set(fonts.slice(0, 2))).toEqual(new Set(preloaded));
  expect(new Set(fonts).size).toBe(fonts.length);
});
