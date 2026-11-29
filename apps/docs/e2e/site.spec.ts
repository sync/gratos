// The browser half of D0's "Done when" (docs/plan.html), against the production container:
// hydration fetches nothing and warns about nothing; a client navigation makes one /graphql
// request whose deferred and streamed parts render after its initial payload; the subscription's
// events render, and leaving the route closes the SSE connection and interrupts the resolver's
// Stream at once (read from /__probe, served when the container runs with DOCS_PROBE=1).
import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";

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

declare global {
  interface Window {
    /** When each part of the page first appeared (performance.now()), by testid and index. */
    __seen?: Record<string, number>;
  }
}

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();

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

test("hydration makes no /graphql request and logs no hydration warning", async ({ page }) => {
  const requests = graphqlRequests(page);
  const messages = consoleMessages(page);
  await page.goto("/docs/relay");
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

test("a client navigation makes one /graphql request; its deferred and streamed parts render after the initial payload", async ({
  page,
}) => {
  await page.goto("/");
  await hydrated(page);
  const requests = graphqlRequests(page);
  // Record when each part of the page first appears.
  await page.evaluate(() => {
    const seen: Record<string, number> = {};
    window.__seen = seen;
    const record = () => {
      const now = performance.now();
      const mark = (name: string, count: number) => {
        for (let index = 0; index < count; index += 1) {
          seen[`${name}#${index}`] ??= now;
        }
      };
      mark("title", document.querySelectorAll("[data-testid=title]").length);
      mark("reading-time", document.querySelectorAll("[data-testid=reading-time]").length);
      mark("section", document.querySelectorAll("[data-testid=section]").length);
      mark("section-detail", document.querySelectorAll("[data-testid=section-detail]").length);
    };
    new MutationObserver(record).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole("link", { name: "Getting started" }).first().click();
  await expect(page.getByTestId("title")).toHaveText("Getting started");
  await expect(page.getByTestId("reading-time")).toHaveText("1 min read");
  await expect(page.getByTestId("section")).toHaveCount(3);
  await expect(page.getByTestId("section-detail")).toHaveCount(3);

  expect(requests).toHaveLength(1);
  const response = await requests[0]?.response();
  expect(response?.headers()["content-type"]).toContain("multipart/mixed");
  const seen = await page.evaluate(() => ({ ...window.__seen }));
  const at = (key: string): number => seen[key] ?? Number.NaN;
  const title = at("title#0");
  expect(title).not.toBeNaN();
  // The initial payload renders the title; everything deferred or streamed comes later.
  for (const key of ["reading-time#0", "section#0", "section#1", "section#2", "section-detail#0"]) {
    expect(at(key), key).toBeGreaterThan(title);
  }
  // Streamed items arrive one by one.
  expect(at("section#1")).toBeGreaterThan(at("section#0"));
  expect(at("section#2")).toBeGreaterThan(at("section#1"));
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
  expect(await requests[0]?.headerValue("accept")).toBe("text/event-stream");

  // Leave the route: the subscription is disposed, its request aborted.
  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page.getByRole("heading", { name: "Gratos" })).toBeVisible();
  await expect.poll(() => failed.length).toBe(1);
  // The server saw the client leave: the subscription's Stream was interrupted, long before its
  // 20 ticks were over.
  await expect
    .poll(async () => (await ends(page)).filter((end) => end.field === "Subscription.tick"))
    .toHaveLength(before + 1);
  const latest = (await ends(page)).filter((end) => end.field === "Subscription.tick").at(-1);
  // D0 finding, for D1 (docs/plan.html, "D0 findings"): the Effect layer closes a Stream source
  // through its async iterator's return(), and Stream.toAsyncIterableWith interrupts the Stream
  // without an annotation, so the Stream sees a bare interrupt where a field resolver sees
  // ClientAbort. When D1 annotates it, this becomes "client".
  test.info().annotations.push({
    type: "D0 finding",
    description: "a subscription Stream sees a bare interrupt, not ClientAbort (moves to D1)",
  });
  expect(latest?.end).toBe("interrupt");
  await expect(page.getByTestId("tick")).toHaveCount(0);
});
