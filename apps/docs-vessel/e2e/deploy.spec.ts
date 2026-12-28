// Old tabs after a deploy, as apps/docs/e2e/deploy.spec.ts for the site's own host: a page from
// build A, then a server of build B (scripts/next-build.ts), which refuses every documentId and
// lacks most scripts of the page's. The site's guard (apps/docs/app/reload.ts) loads the page once
// more from build B, at the address the reader was going to. Where nothing of ours fails, Vessel
// itself does: each navigation tells its build to the server, whose answer has Vessel load the
// document. That one is not guarded, so a test checks that it ends. Skipped without DOCS_URL_B.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { RELOAD_KEY, RELOAD_PARAM } from "../../docs/app/reload.ts";
import { switchingProxy } from "../../docs/e2e/switchingProxy.ts";

const nextBuild = process.env["DOCS_URL_B"];

test.skip(nextBuild === undefined, "DOCS_URL_B (a server of the next build) is not set");

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const sidebarLink = (page: Page, slug: string) =>
  page.locator(`.docs-sidebar a[href="/docs/${slug}"]`);
const headerLink = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Site" }).getByRole("link", { name });

/** The build of the page on screen. */
const buildOf = (page: Page) =>
  page.evaluate(() => {
    const state: unknown = JSON.parse(document.getElementById("__bless")?.textContent ?? "null");
    return typeof state === "object" && state !== null && "build" in state
      ? String(state.build)
      : "";
  });

/** The builds that have used their reload: this one has. */
const spendGuard = async (page: Page) => {
  await page.evaluate(
    ([key, build]) => {
      sessionStorage.setItem(key, JSON.stringify([build]));
    },
    [RELOAD_KEY, await buildOf(page)] as const,
  );
};

const opened: Array<{ readonly close: () => Promise<void> }> = [];

test.afterEach(async () => {
  for (const proxy of opened.splice(0)) {
    await proxy.close();
  }
});

const site = async (baseURL: string | undefined) => {
  const proxy = await switchingProxy(baseURL ?? "", nextBuild ?? "", { assets: "/_bless/" });
  opened.push(proxy);
  return proxy;
};

/** Long enough for a second reload to show. */
const settled = async (page: Page) => {
  await hydrated(page);
  await page.waitForTimeout(1000);
  expect(new URL(page.url()).searchParams.has(RELOAD_PARAM)).toBe(false);
};

test("a retired documentId loads the target once, from the next build", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  // Stored in the browser's cache, which must not answer the reload.
  await page.goto(`${origin}/docs/configuration`);
  await hydrated(page);
  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  await sidebarLink(page, "cli").click();
  await expect(title(page)).toHaveText("CLI");
  const before = await buildOf(page);

  deploy();
  await sidebarLink(page, "configuration").click();
  await expect(page).toHaveURL(/\/docs\/configuration$/);
  await expect(title(page)).toHaveText("Configuration");
  await settled(page);
  expect(documents).toEqual(["/docs/configuration"]);
  expect(failures).toEqual(["retired documentId"]);
  expect(await buildOf(page)).not.toBe(before);

  // The page works: a client navigation on build B, with no document load.
  await sidebarLink(page, "comment-syntax").click();
  await expect(title(page)).toHaveText("Comment syntax");
  expect(documents).toEqual(["/docs/configuration"]);
});

test("a link clicked while the next build's document is on its way wins", async ({
  page,
  baseURL,
}) => {
  const { origin, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  const document = Promise.withResolvers<void>();
  const leaving = Promise.withResolvers<void>();
  await page.route("**/docs/cli?_reload=*", async (route) => {
    leaving.resolve();
    await document.promise;
    await route.continue().catch(() => undefined);
  });
  // Tells the page that the document has been asked for.
  await page.route("**/__leaving", async (route) => {
    await leaving.promise;
    await route.fulfill({ status: 204 });
  });

  deploy();
  // From in the page: Playwright waits for a document on its way.
  await page.evaluate(() => {
    globalThis.document.querySelector<HTMLElement>('.docs-sidebar a[href="/docs/cli"]')?.click();
    void fetch("/__leaving").then(() => {
      globalThis.document.querySelector<HTMLElement>('.site-nav a[href="/changelog"]')?.click();
    });
  });
  // The guard has used its reload, and the changelog's script is gone too.
  await expect(page).toHaveURL(/\/changelog$/);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  document.resolve();
  await settled(page);
  await expect(page).toHaveURL(/\/changelog$/);
  expect(failures).toEqual(["retired documentId"]);
});

test("a missing script loads the target once, from the next build", async ({ page, baseURL }) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  await page.waitForLoadState("networkidle");
  const before = await buildOf(page);

  deploy();
  await headerLink(page, "Changelog").click();
  await expect(page).toHaveURL(/\/changelog$/);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  await settled(page);
  expect(documents).toEqual(["/changelog"]);
  expect(failures.length).toBeGreaterThan(0);
  expect(failures.every((failure) => failure.startsWith("missing /_bless/"))).toBe(true);
  expect(await buildOf(page)).not.toBe(before);

  await headerLink(page, "Docs").click();
  await expect(title(page)).toHaveText("Getting started");
  expect(documents).toEqual(["/changelog"]);
});

test("a missing script shows a notice once this build has reloaded, and loads nothing", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  await page.waitForLoadState("networkidle");
  const before = await buildOf(page);
  await spendGuard(page);

  deploy();
  await headerLink(page, "Changelog").click();
  await expect.poll(() => failures.length).toBeGreaterThan(0);
  const notice = page.getByTestId("stale-build");
  await expect(notice).toBeVisible();
  await page.waitForTimeout(1000);
  expect(documents).toEqual([]);
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect(title(page)).toHaveText("Relay");

  await notice.getByRole("link", { name: "Reload" }).click();
  await expect(page).toHaveURL(/\/changelog$/);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  await settled(page);
  expect(documents).toEqual(["/changelog"]);
  expect(await buildOf(page)).not.toBe(before);
});

test("a click to a page that is all here loads its document once, by Vessel", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  await sidebarLink(page, "cli").click();
  await expect(title(page)).toHaveText("CLI");
  await expect(page.getByTestId("related")).toBeVisible();
  await sidebarLink(page, "configuration").click();
  await expect(title(page)).toHaveText("Configuration");
  const before = await buildOf(page);
  // Our guard has nothing to say here, and could not reload.
  await spendGuard(page);

  deploy();
  // In Relay's store: no query, so no refusal.
  await sidebarLink(page, "cli").click();
  await expect(page).toHaveURL(/\/docs\/cli$/);
  await expect.poll(() => buildOf(page).catch(() => before)).not.toBe(before);
  await expect(title(page)).toHaveText("CLI");
  await settled(page);
  expect(documents).toEqual(["/docs/cli"]);
  expect(failures).toEqual([]);

  await sidebarLink(page, "configuration").click();
  await expect(title(page)).toHaveText("Configuration");
  expect(documents).toEqual(["/docs/cli"]);
});

test("Back to a page still in the store loads its document once, by Vessel", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  await expect(page.getByTestId("related")).toBeVisible();
  await sidebarLink(page, "cli").click();
  await expect(title(page)).toHaveText("CLI");
  const before = await buildOf(page);

  deploy();
  await page.goBack({ waitUntil: "commit" });
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect.poll(() => buildOf(page).catch(() => before)).not.toBe(before);
  await expect(title(page)).toHaveText("Getting started");
  await settled(page);
  expect(documents).toEqual(["/docs/getting-started"]);
  expect(failures).toEqual([]);

  // The next entry is still there, and still the older page's.
  await page.goForward({ waitUntil: "commit" });
  await expect(page).toHaveURL(/\/docs\/cli$/);
  await expect(title(page)).toHaveText("CLI");
  await settled(page);
  expect(documents.filter((path) => path !== "/docs/cli")).toEqual(["/docs/getting-started"]);
});
