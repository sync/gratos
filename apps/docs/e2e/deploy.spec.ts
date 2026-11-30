// Old tabs after a deploy (docs/plan.html D8, "Done when"): a page from build A, then a server from
// build B, where every operation's documentId changed and the route chunks were renamed
// (scripts/next-build.ts). The test serves the page from DOCS_URL (build A) and, once it has
// "deployed", answers every request of the page from DOCS_URL_B (build B) instead, on the same
// origin. Either first failure, a retired documentId or a missing chunk, loads the page exactly
// once more, from build B, at the address the navigation was going to; the page then works,
// client navigation included. Skipped without DOCS_URL_B (CI's docs-e2e job sets it).
import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";

const nextBuild = process.env["DOCS_URL_B"];

test.skip(nextBuild === undefined, "DOCS_URL_B (a server of the next build) is not set");

/** Serves the page from build A until `deploy()`, then every request from build B. */
const deployable = async (page: Page, baseURL: string) => {
  const origin = new URL(baseURL).origin;
  let deployed = false;
  /** What build B refused the page, from the deploy on. */
  const failures: Array<string> = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!deployed || url.origin !== origin) {
      await route.continue();
      return;
    }
    const response = await route.fetch({ url: `${nextBuild ?? ""}${url.pathname}${url.search}` });
    if (url.pathname.startsWith("/assets/") && response.status() === 404) {
      failures.push(`missing ${url.pathname}`);
    }
    if (url.pathname === "/graphql") {
      const body = await response.text();
      if (body.includes("PERSISTED_DOCUMENT_NOT_FOUND")) {
        failures.push("retired documentId");
      }
      await route.fulfill({ response, body });
      return;
    }
    await route.fulfill({ response });
  });
  /** Every document the page loads, from now on. */
  const documents: Array<string> = [];
  page.on("request", (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.push(new URL(request.url()).pathname);
    }
  });
  return {
    documents,
    failures,
    deploy: () => {
      deployed = true;
      documents.length = 0;
    },
  };
};

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();

/** The build version of the page on screen (React Router's manifest version). */
const versionOf = (page: Page) =>
  page.evaluate(() => {
    const manifest = window.__reactRouterManifest;
    return typeof manifest === "object" && manifest !== null && "version" in manifest
      ? String(manifest.version)
      : "";
  });

/** A link of the "Getting started" group of the sidebar (open on its own pages). */
const sidebarLink = (page: Page, slug: string) =>
  page.getByRole("navigation", { name: "Documentation" }).locator(`a[href="/docs/${slug}"]`);

test("a retired documentId loads the target once, from the next build", async ({
  page,
  baseURL,
}) => {
  const { documents, failures, deploy } = await deployable(page, baseURL ?? "");
  await page.goto("/docs/getting-started");
  await hydrated(page);
  // A client navigation on build A: the docs page's chunks are loaded now.
  await sidebarLink(page, "cli").click();
  await expect(page).toHaveURL(/\/docs\/cli$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("CLI");
  const before = await versionOf(page);

  deploy();
  // Same route, chunks loaded: the clientLoader's query sends build A's id, which B refuses.
  await sidebarLink(page, "configuration").click();
  await expect(page).toHaveURL(/\/docs\/configuration$/);
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Configuration");
  expect(documents).toEqual(["/docs/configuration"]);
  expect(failures).toEqual(["retired documentId"]);
  expect(await versionOf(page)).not.toBe(before);

  // The page works: a client navigation on build B, with no document load.
  await sidebarLink(page, "comment-syntax").click();
  await expect(page).toHaveURL(/\/docs\/comment-syntax$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Comment syntax");
  expect(documents).toEqual(["/docs/configuration"]);
  expect(failures).toEqual(["retired documentId"]);
});

test("a missing route chunk loads the target once, from the next build", async ({
  page,
  baseURL,
}) => {
  const { documents, failures, deploy } = await deployable(page, baseURL ?? "");
  await page.goto("/docs/relay");
  await hydrated(page);
  // React Router has discovered the changelog route (its link is on screen): its chunks are
  // build A's names, which build B renamed.
  await page.waitForLoadState("networkidle");
  const before = await versionOf(page);

  deploy();
  const site = page.getByRole("navigation", { name: "Site" });
  await site.getByRole("link", { name: "Changelog" }).click();
  await expect(page).toHaveURL(/\/changelog$/);
  await hydrated(page);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  expect(documents).toEqual(["/changelog"]);
  expect(failures.length).toBeGreaterThan(0);
  expect(failures.every((failure) => /^missing \/assets\/changelog-/.test(failure))).toBe(true);
  expect(await versionOf(page)).not.toBe(before);

  // The page works: a client navigation on build B, with no document load.
  await site.getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Getting started");
  expect(documents).toEqual(["/changelog"]);
});
