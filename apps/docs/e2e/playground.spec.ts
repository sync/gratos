// The playground in the browser (docs/plan.html D7, "Done when"), against a running site started
// with DOCS_PROBE=1: its test SearchIndex holds Query.search's answer while /__search-gate is
// closed, so a query that defers a search gets its initial payload at once and its deferred one
// only when the test opens the gate.
//
// - a deferred query, with an unlabeled @defer, shows each payload as it arrives: the first while
//   the second is still held, then the second, each numbered and timed;
// - the keyboard: Tab indents in the editor, Escape then Tab leaves it, ⌘/Ctrl Enter runs;
// - the URL keeps the query that ran; an "Open in playground" link opens its query, which runs;
// - Stop aborts a running query; without JavaScript, the editor holds the URL's query, Run is
//   disabled and the page says why; the drawer links to the playground; a page with payloads
//   passes axe.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();

const gate = {
  hold: async (page: Page) => {
    expect((await page.request.post("/__search-gate/hold")).status()).toBe(204);
  },
  release: async (page: Page) => {
    expect((await page.request.post("/__search-gate/release")).status()).toBe(204);
  },
};

test.afterEach(async ({ page }) => {
  await gate.release(page);
});

/** A page, then a search in a fragment deferred without a label. */
const DEFERRED = `query Deferred {
  page(slug: "relay") {
    title
  }
  ... @defer {
    search(query: "defer") {
      hits {
        title
      }
    }
  }
}`;

const open = (query: string) => `/playground?${new URLSearchParams({ query }).toString()}`;

const editor = (page: Page) => page.getByRole("textbox", { name: "Query" });
const payloads = (page: Page) => page.getByTestId("playground-payload");
const status = (page: Page) => page.getByTestId("playground-status");

/** The arrival time a payload shows, in milliseconds. */
const arrivalOf = async (page: Page, index: number): Promise<number> => {
  const text = await payloads(page).nth(index).locator(".playground-payload-time").textContent();
  return Number(/\+(\d+) ms/.exec(text ?? "")?.[1] ?? Number.NaN);
};

test("a deferred query with an unlabeled @defer shows each payload as it arrives", async ({
  page,
}) => {
  await gate.hold(page);
  await page.goto(open(DEFERRED));
  await hydrated(page);
  await expect(editor(page)).toHaveValue(DEFERRED);
  await page.getByRole("button", { name: "Run query" }).click();
  // The initial payload is on screen while the deferred one is held on the server.
  await expect(payloads(page)).toHaveCount(1);
  const first = payloads(page).nth(0);
  await expect(first.locator(".playground-payload-head")).toContainText("Payload 1");
  await expect(first.locator("pre")).toContainText('"title": "Relay"');
  await expect(first.locator("pre")).toContainText('"pending"');
  await expect(first.locator("pre")).toContainText('"hasNext": true');
  // No label: the server announces the fragment with an id and a path only.
  await expect(first.locator("pre")).not.toContainText('"label"');
  await expect(status(page)).toContainText("1 payload so far");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(payloads(page)).toHaveCount(1);
  // Released, the deferred payload arrives, after the first.
  await gate.release(page);
  await expect(payloads(page)).toHaveCount(2);
  const second = payloads(page).nth(1);
  await expect(second.locator(".playground-payload-head")).toContainText("Payload 2");
  await expect(second.locator("pre")).toContainText('"incremental"');
  await expect(second.locator("pre")).toContainText('"completed"');
  await expect(second.locator("pre")).toContainText('"hasNext": false');
  await expect(status(page)).toHaveText(/^2 payloads in \d+ ms$/);
  expect(await arrivalOf(page, 1)).toBeGreaterThanOrEqual((await arrivalOf(page, 0)) + 400);
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
});

test("the keyboard: Tab indents, Escape then Tab leaves the editor, Ctrl Enter runs", async ({
  page,
}) => {
  await page.goto(open("{\n}"));
  await hydrated(page);
  const field = editor(page);
  await field.focus();
  // After `{`: Tab inserts two spaces where the caret is.
  await field.evaluate((element: HTMLTextAreaElement) => {
    element.setSelectionRange(1, 1);
  });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("__typename");
  await expect(field).toHaveValue("{\n  __typename\n}");
  await expect(field).toBeFocused();
  // Escape, then Tab: the focus moves on, to the variables.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: /^Variables/ })).toBeFocused();
  await expect(field).toHaveValue("{\n  __typename\n}");
  // Ctrl Enter (⌘ Enter on a Mac) runs, from either field.
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(payloads(page)).toHaveCount(1);
  await expect(payloads(page).nth(0).locator("pre")).toContainText('"__typename": "Query"');
  await expect(status(page)).toHaveText(/^1 payload in \d+ ms$/);
  // The URL holds the query that ran.
  expect(new URL(page.url()).searchParams.get("query")).toBe("{\n  __typename\n}");
});

test("the variables are sent, and a field that is not JSON says so", async ({ page }) => {
  await page.goto(open("query One($slug: String!) {\n  page(slug: $slug) {\n    title\n  }\n}"));
  await hydrated(page);
  const variables = page.getByRole("textbox", { name: /^Variables/ });
  await variables.fill("{ slug: relay }");
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(status(page)).toContainText("The variables are not valid JSON");
  await expect(payloads(page)).toHaveCount(0);
  await variables.fill('{ "slug": "effect" }');
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(payloads(page).nth(0).locator("pre")).toContainText('"title": "Effect resolvers"');
  expect(new URL(page.url()).searchParams.get("variables")).toBe('{ "slug": "effect" }');
});

test("Run, while Back waits for the page before, leaves that page's address alone", async ({
  page,
}) => {
  await page.goto("/changelog");
  await hydrated(page);
  // A page whose first load fails has nothing cached: Back to it fetches.
  await page.route("**/graphql", (route) => route.abort());
  await page.getByRole("link", { name: "Docs", exact: true }).first().click();
  await expect(page).toHaveURL(/getting-started$/);
  await page.unroute("**/graphql");
  await page.getByRole("link", { name: "Playground", exact: true }).first().click();
  await expect(editor(page)).toBeVisible();
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/graphql", async (route) => {
    await held;
    await route.continue();
  });
  await page.goBack();
  await expect(page).toHaveURL(/getting-started$/);
  // The playground is still on screen.
  await editor(page).press("ControlOrMeta+Enter");
  await expect(payloads(page).first()).toBeVisible();
  await expect(page).toHaveURL(/getting-started$/);
  release();
  await expect(page.getByTestId("title")).toHaveText("Getting started");
  await expect(page).toHaveURL(/getting-started$/);
});

test("an answer that is not a 200 says so", async ({ page }) => {
  await page.goto(open("{ nope }"));
  await hydrated(page);
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(status(page)).toHaveText(/^HTTP 400, 1 payload in \d+ ms$/);
});

test("the info button shows the limits, and Escape closes them", async ({ page }) => {
  await page.goto("/playground");
  await hydrated(page);
  const limits = page.locator(".playground-limits");
  await expect(limits).toBeHidden();
  const info = page.getByRole("button", { name: "Limits and keys" });
  await info.click();
  await expect(limits).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(limits).toBeHidden();
  await expect(info).toBeFocused();
});

test("Stop aborts a running query", async ({ page }) => {
  await gate.hold(page);
  await page.goto(open(DEFERRED));
  await hydrated(page);
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(payloads(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(status(page)).toHaveText("Stopped after 1 payload");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await gate.release(page);
  await page.waitForTimeout(200);
  await expect(payloads(page)).toHaveCount(1);
});

for (const width of [1440, 390] as const) {
  test(`a run moves neither the editor nor the panels, at ${String(width)} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await gate.hold(page);
    await page.goto(open(DEFERRED));
    await hydrated(page);
    const top = (selector: string) =>
      page.locator(selector).evaluate((element) => element.getBoundingClientRect().top + scrollY);
    const tops = async () => [
      await top("#playground-query"),
      await top("#playground-variables"),
      await top(".playground-panel"),
    ];
    const before = await tops();
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(payloads(page)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    expect(await tops()).toEqual(before);
    await gate.release(page);
    await expect(payloads(page)).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
    expect(await tops()).toEqual(before);
  });
}

test("beside the editor, a long response scrolls in a panel of the editor's height", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/playground");
  await hydrated(page);
  await page.getByRole("button", { name: "Run query" }).click();
  const panel = page.getByTestId("playground-payloads");
  await expect(payloads(page)).not.toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  const sizes = await panel.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    scrolls: element.scrollHeight > element.clientHeight,
  }));
  const field = await editor(page).evaluate((element) => element.getBoundingClientRect().height);
  expect(sizes).toEqual({ height: field, scrolls: true });
});

test("an Open in playground link opens its query, which runs", async ({ page }) => {
  await page.goto("/docs/relay-converter");
  await hydrated(page);
  const link = page.getByRole("link", { name: "Open in playground" }).first();
  const href = await link.getAttribute("href");
  const query = new URL(href ?? "", "http://docs.test").searchParams.get("query") ?? "";
  expect(query).toContain("query RelatedPages");
  await link.click();
  await expect(page).toHaveURL(/\/playground\?query=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Playground");
  await expect(editor(page)).toHaveValue(query);
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(payloads(page)).toHaveCount(2);
  await expect(page.getByTestId("playground-payloads")).not.toContainText('"errors"');
});

test("/playground works without JavaScript as far as it can, and says what needs it", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(open("{ __typename }"));
  await expect(editor(page)).toHaveValue("{ __typename }");
  await expect(page.getByRole("button", { name: "Run query" })).toBeDisabled();
  // getByText skips <noscript>: the note is found by its class.
  const note = page.locator(".playground-noscript");
  await expect(note).toBeVisible();
  await expect(note).toContainText("Running a query needs JavaScript.");
  await context.close();
});

test("the drawer links to the playground", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/docs/relay");
  await hydrated(page);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await drawer
    .getByRole("navigation", { name: "Site (menu)" })
    .getByRole("link", { name: "Playground" })
    .click();
  await expect(page).toHaveURL(/\/playground$/);
  await expect(drawer).toBeHidden();
});

test.describe("axe, with payloads on screen", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [1440, 390] as const) {
      test(`${theme}, ${String(width)} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme });
        await page.goto("/playground");
        await hydrated(page);
        await page.getByRole("button", { name: "Run query" }).click();
        await expect(payloads(page)).toHaveCount(2);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations
          .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
          .map((violation) => ({
            id: violation.id,
            nodes: violation.nodes.map((node) => node.target.join(" ")).slice(0, 5),
          }));
        expect(serious).toEqual([]);
      });
    }
  }
});
