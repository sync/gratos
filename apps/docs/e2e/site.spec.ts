// The browser half of D0's "Done when" (docs/plan.html), against the production container, on
// the incremental-delivery demo (/demo/:slug, D0's page until D3):
// hydration fetches nothing and warns about nothing; a client navigation makes one /graphql
// request, which renders completely, and whose deferred and streamed parts each render after the
// one before (the response is held back and let through one part at a time); the subscription's
// events render, and leaving the route closes the SSE connection and interrupts the resolver's
// Stream at once, with the abort kind `client` (read from /__probe, served when the container runs
// with DOCS_PROBE=1). Every /graphql request sends a persisted documentId, never a query's text
// (docs/plan.html D1), and asks for graphql 17's incremental format (D2). While a navigation is
// pending, the current page stays on screen with a progress bar, never a full-page fallback, and
// going back to a page still in Relay's store fetches nothing.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";

import { isJsonList, isJsonObject, parseJson } from "../app/relay/convert.ts";
import type { JsonValue } from "../app/relay/convert.ts";

/**
 * Whether a /graphql request sends a persisted document by its id and no query text (D1: the
 * server runs trusted documents only).
 */
const sendsDocumentId = (request: Request): boolean => {
  const body: unknown = request.postDataJSON();
  return (
    typeof body === "object" &&
    body !== null &&
    "documentId" in body &&
    typeof body.documentId === "string" &&
    !("query" in body)
  );
};

/** Every /graphql request the page makes, from now on. */
const graphqlRequests = (page: Page) => {
  const requests: Array<Request> = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/graphql") {
      requests.push(request);
    }
  });
  return requests;
};

/** Every console message the page logs, from now on. */
const consoleMessages = (page: Page) => {
  const messages: Array<string> = [];
  page.on("console", (message) => {
    messages.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => {
    messages.push(`pageerror: ${error.message}`);
  });
  return messages;
};

/** The home page's title (app/routes/home.tsx). */
const HOME_TITLE = "Your docblocks are the schema.";

/** Opens the sidebar's group titled `title` (only the current page's is open at first). */
const openSidebarGroup = (page: Page, title: string) =>
  page
    .getByRole("navigation", { name: "Documentation" })
    .locator("summary")
    .filter({ hasText: new RegExp(`^${title}$`) })
    .click();

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();

/**
 * Counts the DOM changes after which a full-page fallback (`page-pending`) is on the page, from
 * the first byte on: React commits a fallback, and the content that replaces it, in separate
 * tasks, so the observer sees one that shows only for a moment too.
 */
const watchPagePending = (page: Page) =>
  page.addInitScript(() => {
    const seen = { count: 0 };
    Object.assign(window, { pagePendingSeen: seen });
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="page-pending"]') !== null) {
        seen.count += 1;
      }
    }).observe(document, { childList: true, subtree: true });
  });

/** How many full-page fallbacks watchPagePending saw. */
const pagePendingSeen = (page: Page) =>
  page.evaluate(() =>
    "pagePendingSeen" in window &&
    typeof window.pagePendingSeen === "object" &&
    window.pagePendingSeen !== null &&
    "count" in window.pagePendingSeen
      ? window.pagePendingSeen.count
      : undefined,
  );

interface Ended {
  readonly field: string;
  readonly end: string;
}

const isEnded = (value: unknown): value is Ended =>
  typeof value === "object" &&
  value !== null &&
  "field" in value &&
  typeof value.field === "string" &&
  "end" in value &&
  typeof value.end === "string";

/** The resolvers' recorded ends (src/services/Probe.ts). */
const ends = async (page: Page): Promise<Array<Ended>> => {
  const response = await page.request.get("/__probe");
  expect(response.status(), "the container runs with DOCS_PROBE=1").toBe(200);
  const body: unknown = await response.json();
  return Array.isArray(body) ? body.filter(isEnded) : [];
};

/** What the page shows once a part is rendered: counted from the parts released so far. */
interface Shown {
  readingTime: boolean;
  sections: number;
  details: number;
}

/**
 * Counts what each part of pageQuery's response, in graphql 17's format (incrementalSpec=v0.2),
 * adds to the page: a streamed section at once, and a deferred fragment once it is completed (the
 * reading time is announced at ["page"], each section's detail at ["page", "sections", i]).
 */
const partCounter = () => {
  const paths = new Map<string, ReadonlyArray<JsonValue>>();
  return (part: JsonValue, shown: Shown) => {
    if (!isJsonObject(part)) {
      return;
    }
    const listOf = (key: string): ReadonlyArray<JsonValue> => {
      const value = part[key];
      return isJsonList(value) ? value : [];
    };
    for (const entry of listOf("pending")) {
      const path = isJsonObject(entry) ? entry["path"] : undefined;
      if (isJsonObject(entry) && typeof entry["id"] === "string" && Array.isArray(path)) {
        paths.set(entry["id"], path);
      }
    }
    for (const entry of listOf("incremental")) {
      const items = isJsonObject(entry) ? entry["items"] : undefined;
      if (Array.isArray(items)) {
        shown.sections += items.length;
      }
    }
    for (const entry of listOf("completed")) {
      const path =
        isJsonObject(entry) && typeof entry["id"] === "string" ? paths.get(entry["id"]) : undefined;
      if (path?.length === 1) {
        shown.readingTime = true;
      } else if (path?.length === 3) {
        shown.details += 1;
      }
    }
  };
};

/** The response being forwarded: the bytes read so far, and how far they were let through. */
interface Forwarded {
  readonly response: ServerResponse;
  /** "\r\n" + the bytes read so far, so the first delimiter matches like the others. */
  buffer: string;
  readonly delimiter: string;
  /** Where each delimiter found so far ends, in `buffer`. */
  readonly ends: Array<number>;
  written: number;
  released: number;
  done: boolean;
}

interface Gate {
  /**
   * Lets the next part of the response through to the page, and returns its JSON; undefined
   * once the response is over.
   */
  readonly next: () => Promise<JsonValue | undefined>;
  /** How many /graphql requests went through the gate. */
  readonly requests: () => number;
  readonly close: () => Promise<void>;
}

/**
 * Holds back the page's /graphql responses (page.route): each request goes to a proxy in the
 * test process, which reads the site's real multipart response as it streams in, and forwards
 * its bytes one part at a time, each only when the test calls next(). A part reaches the
 * browser with the delimiter after it, which is when the page's reader hands it on.
 */
const gateGraphql = async (page: Page): Promise<Gate> => {
  const upstream = new URL("/graphql", test.info().project.use.baseURL ?? "http://127.0.0.1:3000");
  let requests = 0;
  let current: Forwarded | undefined;
  const changed: Array<() => void> = [];
  const notify = () => {
    for (const wake of changed.splice(0)) {
      wake();
    }
  };
  const proxy = createServer((request: IncomingMessage, response: ServerResponse) => {
    requests += 1;
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void (async () => {
        const answer = await fetch(upstream, {
          method: request.method ?? "POST",
          headers: {
            "content-type": request.headers["content-type"] ?? "application/json",
            accept: request.headers.accept ?? "*/*",
          },
          body: Buffer.concat(chunks),
        });
        const contentType = answer.headers.get("content-type") ?? "";
        const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1] ?? "-";
        response.writeHead(answer.status, { "content-type": contentType });
        const state: Forwarded = {
          response,
          buffer: "\r\n",
          delimiter: `\r\n--${boundary}`,
          ends: [],
          written: 2,
          released: 0,
          done: false,
        };
        current = state;
        notify();
        const decoder = new TextDecoder();
        for await (const chunk of answer.body ?? []) {
          state.buffer += decoder.decode(chunk, { stream: true });
          let from = state.ends.at(-1) ?? 0;
          for (;;) {
            const index = state.buffer.indexOf(state.delimiter, from);
            if (index === -1) {
              break;
            }
            from = index + state.delimiter.length;
            state.ends.push(from);
          }
          notify();
        }
        state.done = true;
        notify();
      })();
    });
  });
  await new Promise<void>((resolve) => {
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const address = proxy.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await page.route("**/graphql", (route) =>
    route.continue({ url: `http://127.0.0.1:${port}/graphql` }),
  );
  const changes = () =>
    new Promise<void>((resolve) => {
      changed.push(resolve);
    });
  return {
    next: async () => {
      for (;;) {
        const state = current;
        // Part n is complete once delimiter n + 1 (the one after it) has arrived.
        const end = state?.ends[state.released + 1];
        if (state !== undefined && end !== undefined) {
          const start = state.ends[state.released] ?? 0;
          const raw = state.buffer.slice(start, end - state.delimiter.length);
          state.response.write(state.buffer.slice(state.written, end));
          state.written = end;
          state.released += 1;
          const json = raw.slice(raw.indexOf("\r\n\r\n") + 4);
          return parseJson(json);
        }
        if (state?.done === true) {
          state.response.end(state.buffer.slice(state.written));
          state.written = state.buffer.length;
          return undefined;
        }
        await changes();
      }
    },
    requests: () => requests,
    close: async () => {
      await page.unroute("**/graphql");
      current?.response.end();
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => {
        proxy.close(() => {
          resolve();
        });
      });
    },
  };
};

test("hydration makes no /graphql request and logs no hydration warning", async ({ page }) => {
  const requests = graphqlRequests(page);
  const messages = consoleMessages(page);
  await page.goto("/demo/relay");
  await hydrated(page);
  // Hydrated with the deferred and streamed parts in place, from the server's payloads.
  await expect(page.getByTestId("title")).toHaveText("Relay");
  await expect(page.getByTestId("reading-time")).toHaveText("1 min read");
  await expect(page.getByTestId("section")).toHaveCount(2);
  await expect(page.getByTestId("section-detail")).toHaveCount(2);
  // Give a late request or warning the time to show up.
  await page.waitForTimeout(500);
  expect(requests.map((request) => request.url())).toEqual([]);
  expect(messages.filter((message) => /hydrat|mismatch|error|warn/i.test(message))).toEqual([]);
});

test("a client navigation makes one /graphql request, and renders its whole response", async ({
  page,
}) => {
  await page.goto("/");
  await hydrated(page);
  const requests = graphqlRequests(page);
  await page.getByRole("link", { name: "Demo" }).first().click();
  await expect(page.getByTestId("title")).toHaveText("Getting started");
  await expect(page.getByTestId("reading-time")).toHaveText("1 min read");
  await expect(page.getByTestId("section")).toHaveCount(3);
  await expect(page.getByTestId("section-detail")).toHaveCount(3);
  expect(requests).toHaveLength(1);
  expect(requests.every(sendsDocumentId)).toBe(true);
  const response = await requests[0]?.response();
  // graphql 17's format, which the app asks for (D2).
  expect(response?.headers()["content-type"]).toBe(
    'multipart/mixed; boundary="-"; incrementalSpec=v0.2',
  );
  expect(await requests[0]?.headerValue("accept")).toContain("incrementalSpec=v0.2");
});

test("a client navigation renders each deferred and streamed part after the one before", async ({
  page,
}) => {
  await page.goto("/");
  await hydrated(page);
  const gate = await gateGraphql(page);
  try {
    await page.getByRole("link", { name: "Demo" }).first().click();
    // Nothing of the page renders before its initial payload is released: the home page stays,
    // with the progress bar.
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: HOME_TITLE })).toBeVisible();
    await expect(page.getByTestId("title")).toHaveCount(0);

    const shown = { readingTime: false, sections: 0, details: 0 };
    const released: Array<typeof shown> = [];
    const countPart = partCounter();
    for (let part = await gate.next(); part !== undefined; part = await gate.next()) {
      countPart(part, shown);
      released.push({ ...shown });
      // The part just released, and every one before it, is on the page; nothing after it is.
      await expect(page.getByTestId("title")).toHaveText("Getting started");
      await expect(page.getByTestId("reading-time")).toHaveCount(shown.readingTime ? 1 : 0);
      await expect(page.getByTestId("reading-time-pending")).toHaveCount(shown.readingTime ? 0 : 1);
      await expect(page.getByTestId("section")).toHaveCount(shown.sections);
      await expect(page.getByTestId("section-detail")).toHaveCount(shown.details);
      await expect(page.getByTestId("section-detail-pending")).toHaveCount(
        shown.sections - shown.details,
      );
    }
    // The initial payload held the title only; the rest came in later parts, all of it.
    expect(released[0]).toEqual({ readingTime: false, sections: 0, details: 0 });
    expect(released.at(-1)).toEqual({ readingTime: true, sections: 3, details: 3 });
    expect(gate.requests()).toBe(1);
  } finally {
    await gate.close();
  }
});

test("the subscription's events render; leaving the route closes the SSE connection", async ({
  page,
}) => {
  await page.goto("/");
  await hydrated(page);
  const before = (await ends(page)).filter((end) => end.field === "Subscription.tick").length;
  const requests = graphqlRequests(page);
  const failed: Array<string> = [];
  page.on("requestfailed", (request) => {
    if (new URL(request.url()).pathname === "/graphql") {
      failed.push(request.failure()?.errorText ?? "failed");
    }
  });
  await page.getByRole("link", { name: "Live" }).first().click();
  await expect(page.getByTestId("tick")).toHaveCount(3, { timeout: 10_000 });
  expect(requests).toHaveLength(1);
  expect(requests.every(sendsDocumentId)).toBe(true);
  expect(await requests[0]?.headerValue("accept")).toBe("text/event-stream");

  // Leave the route: the subscription is disposed, its request aborted.
  await page.getByRole("link", { name: "Gratos", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: HOME_TITLE })).toBeVisible();
  await expect.poll(() => failed.length).toBe(1);
  // The server saw the client leave: the subscription's Stream was interrupted, long before its
  // 20 ticks were over.
  await expect
    .poll(async () => (await ends(page)).filter((end) => end.field === "Subscription.tick"))
    .toHaveLength(before + 1);
  const latest = (await ends(page)).filter((end) => end.field === "Subscription.tick").at(-1);
  // The Stream sees the client leave as a field resolver does (the D0 finding, fixed in D1: the
  // Effect layer closes a Stream source with the request's stop annotation, ClientAbort here).
  expect(latest?.end).toBe("client");
  await expect(page.getByTestId("tick")).toHaveCount(0);
});

test("new subscription inputs start from no ticks, not the previous subscription's", async ({
  page,
}) => {
  await page.goto("/live?count=1&everyMs=50");
  await hydrated(page);
  await expect(page.getByTestId("ticks-done")).toBeVisible({ timeout: 10_000 });
  // The navigation's Live link has the default inputs (20 ticks, every 500 ms): the same route,
  // new inputs. The previous subscription's ticks and its "Done." must not carry over.
  await page.getByRole("link", { name: "Live" }).first().click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId("ticks-done")).toHaveCount(0, { timeout: 2000 });
  await expect(page.getByTestId("tick").first()).toHaveText("Tick 1");
  await page.getByRole("link", { name: "Gratos", exact: true }).first().click();
});

// The docs' own pages (docs/plan.html D3).

test("a docs page hydrates with its deferred panel in place, and fetches nothing", async ({
  page,
}) => {
  const requests = graphqlRequests(page);
  const messages = consoleMessages(page);
  // Counts the nodes removed from the page's body, from the first byte on: hydration keeps the
  // server's DOM (app/components/html.tsx), so a re-render never replaces it.
  await page.addInitScript(() => {
    const removed = { count: 0 };
    Object.assign(window, { removedFromProse: removed });
    new MutationObserver((records) => {
      for (const record of records) {
        const inProse = [...document.querySelectorAll(".prose")].some((prose) =>
          prose.contains(record.target),
        );
        if (inProse) {
          removed.count += record.removedNodes.length;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/docs/relay");
  await hydrated(page);
  await expect(page.getByTestId("title")).toHaveText("Relay");
  await expect(page.getByTestId("related").getByRole("listitem")).toHaveCount(3);
  await page.waitForTimeout(500);
  expect(requests.map((request) => request.url())).toEqual([]);
  expect(
    await page.evaluate(() =>
      "removedFromProse" in window &&
      typeof window.removedFromProse === "object" &&
      window.removedFromProse !== null &&
      "count" in window.removedFromProse
        ? window.removedFromProse.count
        : undefined,
    ),
  ).toBe(0);
  expect(messages.filter((message) => /hydrat|mismatch|error|warn/i.test(message))).toEqual([]);
});

test("a client navigation to a docs page renders the page first, then its deferred panel", async ({
  page,
}) => {
  await page.goto("/");
  await hydrated(page);
  const gate = await gateGraphql(page);
  try {
    await page.getByRole("link", { name: "Get started" }).click();
    // The initial payload: the page, its headings and the sidebar; the panel still pending.
    expect(await gate.next()).toMatchObject({ pending: [{}] });
    await expect(page.getByTestId("title")).toHaveText("Getting started");
    await expect(page.getByRole("navigation", { name: "On this page" })).toBeVisible();
    await expect(page.getByTestId("related-pending")).toBeVisible();
    // The rest: the panel replaces its fallback as its part arrives.
    while ((await gate.next()) !== undefined) {
      // Let each part through; the page is checked once the response is over.
    }
    await expect(page.getByTestId("related")).toBeVisible();
    await expect(page.getByTestId("related-pending")).toHaveCount(0);
    expect(gate.requests()).toBe(1);
  } finally {
    await gate.close();
  }
});

test("a pending navigation keeps the current page, with a progress bar, until the next page's initial payload", async ({
  page,
}) => {
  await watchPagePending(page);
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const gate = await gateGraphql(page);
  try {
    await openSidebarGroup(page, "Relay");
    await page
      .getByRole("navigation", { name: "Documentation" })
      .locator('a[href="/docs/relay"]')
      .click();
    // Pending: the response is held back. Once the page shows the navigation has started, it
    // is the bar over the current page, never a full-page fallback.
    await expect(page.getByRole("progressbar").or(page.getByTestId("page-pending"))).toBeVisible();
    await expect(page.getByTestId("page-pending")).toHaveCount(0);
    await expect(page.getByTestId("title")).toHaveText("Getting started");
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(page).toHaveURL(/\/docs\/getting-started$/);
    // The initial payload: the new page renders, its panel still pending, and the bar is gone.
    expect(await gate.next()).toMatchObject({ pending: [{}] });
    await expect(page).toHaveURL(/\/docs\/relay$/);
    await expect(page.getByTestId("title")).toHaveText("Relay");
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await expect(page.getByTestId("related-pending")).toBeVisible();
    // The rest: the deferred panel arrives after the page.
    while ((await gate.next()) !== undefined) {
      // Let each part through; the page is checked once the response is over.
    }
    await expect(page.getByTestId("related")).toBeVisible();
    expect(gate.requests()).toBe(1);
    // No full-page fallback ever showed.
    expect(await pagePendingSeen(page)).toBe(0);
  } finally {
    await gate.close();
  }
});

test("a pending navigation to another route keeps the current page too", async ({ page }) => {
  await watchPagePending(page);
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const gate = await gateGraphql(page);
  try {
    // The header's link: a new route component, whose page has never been on screen.
    await page
      .getByRole("navigation", { name: "Site" })
      .getByRole("link", { name: "Changelog" })
      .click();
    await expect(page.getByRole("progressbar").or(page.getByTestId("page-pending"))).toBeVisible();
    await expect(page.getByTestId("page-pending")).toHaveCount(0);
    await expect(page.getByTestId("title")).toHaveText("Getting started");
    await expect(page.getByRole("progressbar")).toBeVisible();
    // The initial payload: the changelog renders, with its first entry, and the bar is gone.
    await gate.next();
    await expect(page.getByTestId("title")).toHaveText("Changelog");
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await expect(page.getByTestId("changelog-entry").first()).toBeVisible();
    while ((await gate.next()) !== undefined) {
      // Let the streamed entries through.
    }
    expect(gate.requests()).toBe(1);
    expect(await pagePendingSeen(page)).toBe(0);
  } finally {
    await gate.close();
  }
});

test("going back and forward to pages in the store makes no /graphql request", async ({ page }) => {
  await watchPagePending(page);
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const requests = graphqlRequests(page);
  await openSidebarGroup(page, "Relay");
  await page
    .getByRole("navigation", { name: "Documentation" })
    .locator('a[href="/docs/relay"]')
    .click();
  await expect(page.getByTestId("title")).toHaveText("Relay");
  await expect(page.getByTestId("related")).toBeVisible();
  expect(requests).toHaveLength(1);
  // The whole response is in the store before leaving the page.
  await (await requests[0]?.response())?.finished();
  // Back to the hydrated page, then forward to the client-loaded one: both from the store, whole.
  await page.goBack();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  await expect(page.getByTestId("title")).toHaveText("Getting started");
  await expect(page.getByTestId("related")).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect(page.getByTestId("title")).toHaveText("Relay");
  await expect(page.getByTestId("related")).toBeVisible();
  // Give a late request the time to show up.
  await page.waitForTimeout(500);
  expect(requests).toHaveLength(1);
  expect(await pagePendingSeen(page)).toBe(0);
});

test("a link in a page's body navigates on the client, and a fragment link stays native", async ({
  page,
}) => {
  await page.goto("/docs/relay");
  await hydrated(page);
  const requests = graphqlRequests(page);
  const documents: Array<string> = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document") {
      documents.push(request.url());
    }
  });
  // A heading's anchor, inside the body: the browser scrolls, and nothing is fetched.
  await page.locator('.prose a.anchor[href="#connections"]').click();
  await expect(page).toHaveURL(/\/docs\/relay#connections$/);
  // A cross-page link in the markdown: one /graphql request (the route's clientLoader), no
  // document request.
  await page.locator('.prose a[href="/docs/relay-ssr"]').first().click();
  await expect(page).toHaveURL(/\/docs\/relay-ssr$/);
  await expect(page.getByTestId("title")).toHaveText("Server rendering");
  expect(documents).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(requests.every(sendsDocumentId)).toBe(true);
});

test("the changelog streams its entries on a client navigation", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const requests = graphqlRequests(page);
  await page
    .getByRole("navigation", { name: "Documentation" })
    .getByRole("link", {
      name: "Changelog",
    })
    .click();
  await expect(page.getByTestId("title")).toHaveText("Changelog");
  await expect(page.getByTestId("changelog-entry").first()).toContainText("gratos");
  expect(requests).toHaveLength(1);
  expect(requests.every(sendsDocumentId)).toBe(true);
  const response = await requests[0]?.response();
  expect(response?.headers()["content-type"]).toBe(
    'multipart/mixed; boundary="-"; incrementalSpec=v0.2',
  );
});

/** The colour a token of `variable` has, and that variable's colour, both as computed. */
const tokenColours = (page: Page, variable: string) =>
  page
    .locator(`pre.shiki span[style*="var(${variable})"]`)
    .first()
    .evaluate((token, name) => {
      const probe = document.createElement("span");
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name);
      document.body.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return { actual: getComputedStyle(token).color, expected, html: token.outerHTML };
    }, variable);

test("a highlighted block renders in light and dark from the same HTML", async ({ page }) => {
  const variables = [
    "--shiki-token-keyword",
    "--shiki-token-string-expression",
    "--shiki-token-comment",
    "--shiki-token-function",
  ];
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/docs/getting-started");
  const light = await Promise.all(variables.map((variable) => tokenColours(page, variable)));
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await Promise.all(variables.map((variable) => tokenColours(page, variable)));
  for (const [index, variable] of variables.entries()) {
    const [inLight, inDark] = [light[index], dark[index]];
    // One block: the same token, the same HTML, in both themes.
    expect(inDark?.html, variable).toBe(inLight?.html);
    // Its colour is its theme's variable, and the two themes' colours differ.
    expect(inLight?.actual, variable).toBe(inLight?.expected);
    expect(inDark?.actual, variable).toBe(inDark?.expected);
    expect(inDark?.actual, variable).not.toBe(inLight?.actual);
  }
  // The theme control's choice wins over the system's (D5): dark, with a light system.
  await page.emulateMedia({ colorScheme: "light" });
  await hydrated(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const forced = await tokenColours(page, "--shiki-token-keyword");
  expect(forced.actual).toBe(dark[0]?.actual);
});
