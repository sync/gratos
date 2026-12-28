// Old tabs after a deploy (docs/plan.html D8, "Done when"): a page from build A, then a server from
// build B, where every operation's documentId changed and the route chunks were renamed
// (scripts/next-build.ts). The page is served through a local proxy (switchingProxy) that forwards
// every request to DOCS_URL (build A) and, once the test has "deployed", to DOCS_URL_B (build B):
// one origin whose server changes, with the browser's HTTP cache on (Playwright's page.route
// would turn it off). Either first failure, a retired documentId or a missing chunk, loads the
// page exactly once more, from build B, at the address the navigation was going to, never from
// the cache; the page then works, client navigation included. When the guard has spent its
// reload, a navigation that needs a missing chunk never starts, and the page says so. Both hold
// for a route the page has not visited, its discovery sent to build B: every route is in the
// page's manifest, so the page never asks React Router's server for one. A click superseded by a
// Back, whose chunk fails only after it, loads nothing and shows nothing. Skipped without
// DOCS_URL_B (CI's docs-e2e job sets it).
import { createServer, request as httpRequest } from "node:http";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { RELOAD_KEY, RELOAD_PARAM } from "../app/reload.ts";

const nextBuild = process.env["DOCS_URL_B"];

test.skip(nextBuild === undefined, "DOCS_URL_B (a server of the next build) is not set");

/**
 * A proxy on 127.0.0.1 that forwards each request to `before` until `deploy()`, then to `after`,
 * as is (method, headers, body, and the answer's status, headers and body, streamed). From the
 * deploy on, it records each document, `.data` and `.md` request the browser sends (a response
 * the browser takes from its cache never reaches it), any request carrying `_reload`, and what
 * build B refused the page: a missing asset, a retired documentId. It records every request for
 * React Router's route manifest (`/__manifest`, lazy route discovery) too; with
 * `discoveryAfterDeploy`, those go to `after` from the start, as when a deploy comes between a
 * page's load and its discovery of the routes it links to.
 */
const switchingProxy = async (
  before: string,
  after: string,
  { discoveryAfterDeploy = false }: { readonly discoveryAfterDeploy?: boolean } = {},
) => {
  let deployed = false;
  const documents: Array<string> = [];
  const dataRequests: Array<string> = [];
  const markdownRequests: Array<{ readonly path: string; readonly conditional: boolean }> = [];
  const reloadRequests: Array<string> = [];
  const failures: Array<string> = [];
  const manifests: Array<string> = [];
  const server = createServer((incoming, outgoing) => {
    const path = incoming.url ?? "/";
    const parsed = new URL(path, before);
    const manifest = parsed.pathname === "/__manifest";
    if (manifest) {
      manifests.push(path);
    }
    const upstream = new URL(deployed || (manifest && discoveryAfterDeploy) ? after : before);
    const recording = deployed;
    if (recording && incoming.headers["sec-fetch-dest"] === "document") {
      documents.push(parsed.pathname);
    }
    if (recording && parsed.pathname.endsWith(".data")) {
      dataRequests.push(parsed.pathname);
    }
    if (recording && parsed.pathname.endsWith(".md")) {
      markdownRequests.push({
        path: parsed.pathname,
        conditional: typeof incoming.headers["if-none-match"] === "string",
      });
    }
    if (recording && parsed.searchParams.has(RELOAD_PARAM)) {
      reloadRequests.push(path);
    }
    const forwarded = httpRequest(
      new URL(path, upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: upstream.host } },
      (answer) => {
        const pathname = new URL(path, upstream).pathname;
        if (recording && pathname.startsWith("/assets/") && answer.statusCode === 404) {
          failures.push(`missing ${pathname}`);
        }
        if (recording && pathname === "/graphql") {
          let body = "";
          answer.on("data", (chunk: Buffer) => {
            body += chunk.toString();
          });
          answer.on("end", () => {
            if (body.includes("PERSISTED_DOCUMENT_NOT_FOUND")) {
              failures.push("retired documentId");
            }
          });
        }
        outgoing.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(outgoing);
      },
    );
    forwarded.on("error", () => {
      outgoing.destroy();
    });
    outgoing.on("close", () => {
      if (!outgoing.writableFinished) {
        forwarded.destroy();
      }
    });
    incoming.pipe(forwarded);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the proxy has no port");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    documents,
    dataRequests,
    markdownRequests,
    reloadRequests,
    failures,
    manifests,
    deploy: () => {
      deployed = true;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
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

/** The proxies a test opened, closed after it. */
const opened: Array<{ readonly close: () => Promise<void> }> = [];

test.afterEach(async () => {
  for (const proxy of opened.splice(0)) {
    await proxy.close();
  }
});

/** The site through a switching proxy from DOCS_URL to DOCS_URL_B, closed after the test. */
const site = async (
  baseURL: string | undefined,
  options?: Parameters<typeof switchingProxy>[2],
) => {
  const proxy = await switchingProxy(baseURL ?? "", nextBuild ?? "", options);
  opened.push(proxy);
  return proxy;
};

/** The page's address carries no `_reload` (the client removed it before hydrating). */
const expectClean = (page: Page) =>
  expect.poll(() => new URL(page.url()).searchParams.has(RELOAD_PARAM)).toBe(false);

test("a retired documentId loads the target once, from the next build", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/getting-started`);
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
  await expectClean(page);

  // The page works: a client navigation on build B, with no document load.
  await sidebarLink(page, "comment-syntax").click();
  await expect(page).toHaveURL(/\/docs\/comment-syntax$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Comment syntax");
  expect(documents).toEqual(["/docs/configuration"]);
  expect(failures).toEqual(["retired documentId"]);
});

test("a guard reload loads build B even when the target was visited on build A", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  // Build A's page for /docs/configuration is stored in the browser's HTTP cache (`no-cache`):
  // revalidation alone prevents reusing it now, and `reloadOnce`'s `_reload` token remains
  // defense-in-depth against any intermediary cache (removed before hydration, checked below).
  await page.goto(`${origin}/docs/configuration`);
  await hydrated(page);
  // Another document of build A, whose Relay store does not hold the configuration page.
  await page.goto(`${origin}/docs/cli`);
  await hydrated(page);
  const before = await versionOf(page);

  deploy();
  // The clientLoader's query sends build A's id, which B refuses: the reload must load build B's
  // page, not the cached build A one (which would spend the guard on build A).
  await sidebarLink(page, "configuration").click();
  await expect(page).toHaveURL(/\/docs\/configuration$/);
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Configuration");
  expect(failures).toEqual(["retired documentId"]);
  expect(await versionOf(page)).not.toBe(before);
  expect(documents).toEqual(["/docs/configuration"]);
  await expectClean(page);

  // The page works: a client navigation on build B, with no document load.
  await sidebarLink(page, "comment-syntax").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Comment syntax");
  expect(documents).toEqual(["/docs/configuration"]);
  expect(failures).toEqual(["retired documentId"]);
});

test("a missing route chunk loads the target once, from the next build", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  // The changelog route is in the page's manifest (every route is): its chunks are build A's
  // names, which build B renamed.
  await page.waitForLoadState("networkidle");
  const before = await versionOf(page);

  deploy();
  const nav = page.getByRole("navigation", { name: "Site" });
  await nav.getByRole("link", { name: "Changelog" }).click();
  await expect(page).toHaveURL(/\/changelog$/);
  await hydrated(page);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  expect(documents).toEqual(["/changelog"]);
  expect(failures.length).toBeGreaterThan(0);
  expect(failures.every((failure) => /^missing \/assets\/changelog-/.test(failure))).toBe(true);
  expect(await versionOf(page)).not.toBe(before);
  await expectClean(page);

  // The page works: a client navigation on build B, with no document load.
  await nav.getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Getting started");
  expect(documents).toEqual(["/changelog"]);
});

test("a missing route chunk the guard may not reload for shows a notice, and loads nothing", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  await page.waitForLoadState("networkidle");
  // This build has reloaded once already: the guard refuses another reload.
  const before = await versionOf(page);
  await page.evaluate(
    ([key, version]) => {
      window.sessionStorage.setItem(key, JSON.stringify([version]));
    },
    [RELOAD_KEY, before] as const,
  );

  deploy();
  const nav = page.getByRole("navigation", { name: "Site" });
  await nav.getByRole("link", { name: "Changelog" }).click();
  // The navigation never started: nothing loads (React Router would reload the page it leaves,
  // within milliseconds of the failed import; the wait shows that nothing does).
  await expect.poll(() => failures.length).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(documents).toEqual([]);
  // The page stays, and says why, with a link to the target.
  const notice = page.getByTestId("stale-build");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute("role", "alert");
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Relay");
  expect(documents).toEqual([]);
  expect(await versionOf(page)).toBe(before);
  expect(failures.every((failure) => /^missing \/assets\/changelog-/.test(failure))).toBe(true);

  // The notice's link loads the target, fresh, from build B.
  await notice.getByRole("link", { name: "Reload" }).click();
  await expect(page).toHaveURL(/\/changelog$/);
  await hydrated(page);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  expect(documents).toEqual(["/changelog"]);
  expect(await versionOf(page)).not.toBe(before);
  await expectClean(page);
  await expect(page.getByTestId("stale-build")).toHaveCount(0);
});

// A native Back or Forward is a navigation React Router handles from the browser's popstate,
// without calling its navigate: the guard counts it too, so a click it superseded, whose chunk
// fails only after the Back, loads nothing and shows nothing (the reader has left its target).

test("a Back after a click whose chunk fails later loads nothing and shows nothing", async ({
  page,
  baseURL,
}) => {
  const { origin } = await site(baseURL);
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  const nav = page.getByRole("navigation", { name: "Site" });
  const heading = page.getByRole("heading", { level: 1 });
  // A client navigation, so Back has an entry of this document to return to.
  await nav.getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(heading).toHaveText("Getting started");
  await page.waitForLoadState("networkidle");

  // From here on: every document the page loads, and the changelog's chunks held, then missing.
  const documents: Array<string> = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.resourceType() === "document") {
      documents.push(new URL(request.url()).pathname);
    }
  });
  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const failed = Promise.withResolvers<void>();
  await page.route("**/assets/changelog-*", async (route) => {
    requested.resolve();
    await release.promise;
    await route.fulfill({ status: 404, headers: { "cache-control": "no-store" }, body: "" });
    failed.resolve();
  });

  await nav.getByRole("link", { name: "Changelog" }).click();
  await requested.promise;
  // Back, while the click's import is held; the POP completes.
  await page.goBack({ waitUntil: "commit" });
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect(heading).toHaveText("Relay");

  // Now the click's import fails: nothing loads (the guard used to load /changelog, the target
  // the reader left, within milliseconds; the wait shows that nothing does), and no notice.
  release.resolve();
  await failed.promise;
  await page.waitForTimeout(1500);
  expect(documents).toEqual([]);
  await expect(page.getByTestId("stale-build")).toHaveCount(0);
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect(heading).toHaveText("Relay");
});

// A route the page has not visited, whose discovery reached build B: with React Router's lazy
// route discovery, the route was not in the page's manifest, and React Router's own reload for it
// (a version mismatch) skipped the app's guard. Every route is in the page's manifest now
// (routeDiscovery "initial"), so the page asks for no manifest, and the app's guard handles it.

test("a route the page has not visited loads once, fresh, from the next build", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, manifests, deploy } = await site(baseURL, {
    discoveryAfterDeploy: true,
  });
  // Build A's page for /changelog is stored in the browser's HTTP cache (`no-cache`).
  await page.goto(`${origin}/changelog`);
  await hydrated(page);
  // Another document of build A, which has not visited /changelog.
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  await page.waitForLoadState("networkidle");
  const before = await versionOf(page);

  deploy();
  const nav = page.getByRole("navigation", { name: "Site" });
  await nav.getByRole("link", { name: "Changelog" }).click();
  await expect(page).toHaveURL(/\/changelog$/);
  await hydrated(page);
  await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
  // One document load, of the target, from build B: never the cached build A page.
  expect(documents).toEqual(["/changelog"]);
  expect(failures.length).toBeGreaterThan(0);
  expect(await versionOf(page)).not.toBe(before);
  expect(manifests).toEqual([]);
  await expectClean(page);

  // The page works: a client navigation on build B, with no document load.
  await nav.getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Getting started");
  expect(documents).toEqual(["/changelog"]);
});

test("a route the page has not visited, when the guard may not reload, shows the notice", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, failures, manifests, deploy } = await site(baseURL, {
    discoveryAfterDeploy: true,
  });
  await page.goto(`${origin}/docs/relay`);
  await hydrated(page);
  await page.waitForLoadState("networkidle");
  // This build has reloaded once already: the guard refuses another reload.
  const before = await versionOf(page);
  await page.evaluate(
    ([key, version]) => {
      window.sessionStorage.setItem(key, JSON.stringify([version]));
    },
    [RELOAD_KEY, before] as const,
  );

  deploy();
  const nav = page.getByRole("navigation", { name: "Site" });
  await nav.getByRole("link", { name: "Changelog" }).click();
  // Nothing loads (React Router's own reload for an undiscovered route would, within
  // milliseconds; the wait shows that nothing does), and the page says why.
  await page.waitForTimeout(1500);
  expect(documents).toEqual([]);
  await expect(page.getByTestId("stale-build")).toBeVisible();
  expect(failures.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(/\/docs\/relay$/);
  expect(await versionOf(page)).toBe(before);
  expect(manifests).toEqual([]);
});

// Smoke check: Chromium's own reload sends `Cache-Control: max-age=0`, so this passes even with
// a 60 s page cache; kept to verify an ordinary reload straight from build A lands on build B
// with no `_reload`.
test("smoke: an ordinary reload directly from build A gets build B with no _reload", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, reloadRequests, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  const before = await versionOf(page);

  deploy();

  await page.reload();
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Getting started");
  expect(await versionOf(page)).not.toBe(before);
  expect(documents).toEqual(["/docs/getting-started"]);
  expect(reloadRequests).toEqual([]);
  expect(failures).toEqual([]);
  await expectClean(page);
});

// Discriminating: fails under `public, max-age=60`, because Chromium serves the cached build A
// document from its HTTP cache without contacting build B.
test("an ordinary navigation to a cached page gets build B within 60 s, with no _reload", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, reloadRequests, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  await page.goto(`${origin}/docs/configuration`);
  await hydrated(page);
  const before = await versionOf(page);

  deploy();

  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Getting started");
  expect(await versionOf(page)).not.toBe(before);
  expect(documents).toEqual(["/docs/getting-started"]);
  expect(reloadRequests).toEqual([]);
  expect(failures).toEqual([]);
  await expectClean(page);
});

// Discriminating: fails under `public, max-age=60`, because Chromium serves build A's `.data`
// payload from its HTTP cache without contacting build B. Each build embeds its own persisted
// `documentId` key in `preloaded.key`, so build B's payload differs from build A's.
test("a .data fetch across a deploy gets build B's payload within 60 s", async ({
  page,
  baseURL,
}) => {
  const { origin, dataRequests, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/configuration`);
  await hydrated(page);
  const before = await page.evaluate(async () => {
    const response = await fetch("/docs/configuration.data");
    return { status: response.status, body: await response.text() };
  });
  expect(before.status).toBe(200);
  expect(before.body.length).toBeGreaterThan(0);

  deploy();

  const after = await page.evaluate(async () => {
    const response = await fetch("/docs/configuration.data");
    return { status: response.status, body: await response.text() };
  });
  expect(after.status).toBe(200);
  expect(dataRequests).toEqual(["/docs/configuration.data"]);
  expect(after.body).not.toBe(before.body);
});

// Discriminating: fails under `public, max-age=60`, because "Copy page as Markdown" fetches
// `/docs/<slug>.md` and Chromium would serve build A's cached Markdown without revalidating.
test("a Markdown copy fetch revalidates against build B within 60 s", async ({ page, baseURL }) => {
  const { origin, markdownRequests, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/configuration`);
  await hydrated(page);
  const before = await page.evaluate(async () => {
    const response = await fetch("/docs/configuration.md");
    return { status: response.status, body: await response.text() };
  });
  expect(before.status).toBe(200);
  expect(before.body).toContain("# Configuration");

  deploy();

  const after = await page.evaluate(async () => {
    const response = await fetch("/docs/configuration.md");
    return { status: response.status, body: await response.text() };
  });
  expect(after.status).toBe(200);
  expect(after.body).toContain("# Configuration");
  expect(markdownRequests).toEqual([{ path: "/docs/configuration.md", conditional: true }]);
});

// Smoke check: client navigation goes through `/graphql` (`no-store`); verifies that once a tab
// lands on build B via an ordinary navigation, client navigation to a page visited on build A
// needs no document load, no `_reload` and no stale-build recovery.
test("smoke: an ordinary client navigation on build B needs no reload", async ({
  page,
  baseURL,
}) => {
  const { origin, documents, reloadRequests, failures, deploy } = await site(baseURL);
  await page.goto(`${origin}/docs/configuration`);
  await hydrated(page);
  const before = await versionOf(page);

  deploy();

  await page.goto(`${origin}/docs/getting-started`);
  await hydrated(page);
  expect(await versionOf(page)).not.toBe(before);

  await sidebarLink(page, "configuration").click();
  await expect(page).toHaveURL(/\/docs\/configuration$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Configuration");
  expect(await versionOf(page)).not.toBe(before);
  expect(documents).toEqual(["/docs/getting-started"]);
  expect(reloadRequests).toEqual([]);
  expect(failures).toEqual([]);
  await expectClean(page);
});
