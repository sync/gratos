// Search in the browser (docs/plan.html D6, "Done when"), against the production container
// started with DOCS_PROBE=1: its SearchIndex holds every search's second stage while the test
// closes /__search-gate, so the next keystroke always arrives first, and /__probe has each
// search resolver's end.
//
// - Each keystroke aborts the previous subscription: at most one search is active in the browser
//   at a time, and none once the last one completes; the server sees every replaced
//   subscription's abort (the abort kind `client`) within 1 s. Closing the palette aborts its
//   subscription too: the browser closes the SSE connection, and the resolver sees `client`.
// - A result of a replaced search never renders, even when it arrives after the next search's.
// - The palette renders the stages in order, and its ranked results are the search page's.
// - The palette works from the keyboard (⌘K, Ctrl K, `/`, arrows, Home, End, Enter, Escape), keeps
//   recent searches (and works with storage blocked), and passes axe in both themes at 1440 and
//   390 px, where it is full-screen.
// - /search works without JavaScript, and hydrates without a request.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";

const hydrated = (page: Page) => expect(page.locator("html[data-hydrated=true]")).toBeAttached();

const palette = (page: Page) => page.getByRole("dialog", { name: "Search the documentation" });
const field = (page: Page) => page.getByRole("combobox", { name: "Search the documentation" });
/** The listbox, hidden or not: its data-query and data-stage are there while it has no options. */
const listbox = (page: Page) => palette(page).getByRole("listbox", { includeHidden: true });

/** Waits until the palette shows `stage` of the search for `query`. */
const showsStage = async (page: Page, query: string, stage: string) => {
  await expect(listbox(page)).toHaveAttribute("data-query", query);
  await expect(listbox(page)).toHaveAttribute("data-stage", stage);
};

const gate = {
  hold: async (page: Page) => {
    expect((await page.request.post("/__search-gate/hold")).status()).toBe(204);
  },
  release: async (page: Page) => {
    expect((await page.request.post("/__search-gate/release")).status()).toBe(204);
  },
  held: async (page: Page): Promise<number> => {
    const body: unknown = await (await page.request.get("/__search-gate")).json();
    return typeof body === "object" &&
      body !== null &&
      "held" in body &&
      typeof body.held === "number"
      ? body.held
      : -1;
  },
};

interface Ended {
  readonly field: string;
  readonly end: string;
  readonly detail?: string;
}

const isEnded = (value: unknown): value is Ended =>
  typeof value === "object" &&
  value !== null &&
  "field" in value &&
  typeof value.field === "string" &&
  "end" in value &&
  typeof value.end === "string";

/** How the search resolver of `query` ended, if it has: the last such end in /__probe. */
const searchEnd = async (page: Page, query: string): Promise<string | undefined> => {
  const response = await page.request.get("/__probe");
  expect(response.status(), "the container runs with DOCS_PROBE=1").toBe(200);
  const body: unknown = await response.json();
  const ends = Array.isArray(body) ? body.filter(isEnded) : [];
  return ends.findLast((end) => end.field === "Subscription.search" && end.detail === query)?.end;
};

/** A query no other test sends, so its probe entries are this test's alone. */
const fresh = (prefix: string) => `${prefix}${Date.now().toString(36)}`;

/**
 * Counts the page's search subscriptions (its fetches that accept text/event-stream): one is
 * active from its fetch until its signal aborts or its body ends. With `ignoreAbort`, the fetch
 * is made without the signal, so an aborted subscription keeps receiving from the network, and
 * the events that arrive after its abort are counted (`late`).
 */
const countSearches = (page: Page, options: { readonly ignoreAbort?: boolean } = {}) =>
  page.addInitScript((ignoreAbort: boolean) => {
    const counts = { active: 0, max: 0, started: 0, late: 0 };
    Object.assign(window, { searchCounts: counts });
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (new Headers(init?.headers).get("accept") !== "text/event-stream") {
        return original(input, init);
      }
      let active = true;
      let aborted = false;
      counts.active += 1;
      counts.started += 1;
      counts.max = Math.max(counts.max, counts.active);
      const end = () => {
        if (active) {
          active = false;
          counts.active -= 1;
        }
      };
      init?.signal?.addEventListener(
        "abort",
        () => {
          aborted = true;
          end();
        },
        { once: true },
      );
      try {
        const response = await original(input, ignoreAbort ? { ...init, signal: null } : init);
        if (response.body === null) {
          end();
          return response;
        }
        const decoder = new TextDecoder();
        const body = response.body.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              if (aborted) {
                counts.late +=
                  decoder.decode(chunk, { stream: true }).split("event: next").length - 1;
              }
              controller.enqueue(chunk);
            },
            flush: end,
          }),
        );
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (error) {
        end();
        throw error;
      }
    };
  }, options.ignoreAbort === true);

interface Counts {
  readonly active: number;
  readonly max: number;
  readonly started: number;
  readonly late: number;
}

const isCounts = (value: unknown): value is Counts =>
  typeof value === "object" &&
  value !== null &&
  "active" in value &&
  typeof value.active === "number" &&
  "max" in value &&
  typeof value.max === "number" &&
  "started" in value &&
  typeof value.started === "number" &&
  "late" in value &&
  typeof value.late === "number";

/** What countSearches has counted so far. */
const counts = async (page: Page): Promise<Counts> => {
  const text = await page.evaluate(() =>
    JSON.stringify("searchCounts" in window ? window.searchCounts : null),
  );
  const value: unknown = JSON.parse(text);
  if (!isCounts(value)) {
    throw new Error("countSearches was not set up on this page");
  }
  return value;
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

/** Every console message and page error, from now on. */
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

/** The header's Search control: a link to /search, which opens the palette once hydrated. */
const searchLink = (page: Page) =>
  page.getByRole("banner").getByRole("link", { name: "Search", exact: true });

const openPalette = async (page: Page) => {
  await searchLink(page).click();
  await expect(field(page)).toBeFocused();
};

test.afterEach(async ({ page }) => {
  // A failed test must not leave the gate closed for the next.
  await gate.release(page);
});

test("each keystroke aborts the previous subscription: one search at a time, none at the end", async ({
  page,
}) => {
  await countSearches(page);
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const requests = graphqlRequests(page);
  // The queries of the /graphql requests the browser cut short.
  const failed = new Set<string>();
  page.on("requestfailed", (request) => {
    const body: unknown = request.postDataJSON();
    if (new URL(request.url()).pathname === "/graphql") {
      failed.add(JSON.stringify(body));
    }
  });
  const word = fresh("q");
  const typed = Array.from({ length: 5 }, (_, index) => word.slice(0, index + 1 + word.length - 5));
  await gate.hold(page);
  await openPalette(page);
  let previous: string | undefined;
  for (const query of typed) {
    await field(page).fill(query);
    // Its first stage renders; its second is held on the server.
    await showsStage(page, query, "TITLES");
    await expect.poll(() => gate.held(page)).toBe(1);
    if (previous !== undefined) {
      // The replaced search's resolver saw the client leave, within 1 s of the keystroke.
      const replaced = previous;
      await expect
        .poll(() => searchEnd(page, replaced), { timeout: 1000, intervals: [25] })
        .toBe("client");
    }
    expect((await counts(page)).active).toBe(1);
    previous = query;
  }
  // The last search is never replaced: released, it completes, and nothing stays active.
  await gate.release(page);
  const last = typed.at(-1) ?? "";
  await showsStage(page, last, "RANKED");
  await expect.poll(() => searchEnd(page, last)).toBe("success");
  await expect.poll(async () => (await counts(page)).active).toBe(0);
  const seen = await counts(page);
  expect(seen.started).toBe(typed.length);
  expect(seen.max).toBe(1);
  expect(requests).toHaveLength(typed.length);
  for (const request of requests) {
    expect(await request.headerValue("accept")).toBe("text/event-stream");
    const body: unknown = request.postDataJSON();
    expect(body).toMatchObject({ documentId: expect.any(String) });
    expect(body).not.toHaveProperty("query");
  }
  // Every replaced subscription's request was aborted by the browser. (The last one may be
  // reported too: once it has read `complete`, the subscribe function cancels the rest of its
  // body, which the server had already finished, as its probe end, success, shows.)
  const aborted = (query: string) =>
    [...failed].some((body) => body.includes(JSON.stringify({ query })));
  await expect.poll(() => typed.slice(0, -1).filter(aborted)).toEqual(typed.slice(0, -1));
});

test("closing the palette aborts its search: the SSE connection closes, and the resolver sees client", async ({
  page,
}) => {
  await countSearches(page);
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const requests = graphqlRequests(page);
  // The /graphql requests the browser cut short.
  const failed: Array<string> = [];
  page.on("requestfailed", (request) => {
    if (new URL(request.url()).pathname === "/graphql") {
      failed.push(JSON.stringify(request.postDataJSON()));
    }
  });
  const query = fresh("close");
  await gate.hold(page);
  await openPalette(page);
  await field(page).fill(query);
  // Its first stage renders, over SSE; its second is held on the server.
  await showsStage(page, query, "TITLES");
  expect(requests).toHaveLength(1);
  expect(await requests[0]?.headerValue("accept")).toBe("text/event-stream");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect.poll(async () => (await counts(page)).active).toBe(0);
  // The browser closed the connection, and the server saw the client leave: the resolver's
  // Stream was interrupted with the abort kind client, long before its stages were over.
  await expect.poll(() => failed.filter((body) => body.includes(query))).toHaveLength(1);
  await expect
    .poll(() => searchEnd(page, query), { timeout: 1000, intervals: [25] })
    .toBe("client");
});

test("a replaced search's result never renders, even when it arrives after the next search's", async ({
  page,
}) => {
  // The fault: the browser's fetch ignores the abort, so the replaced search's stream stays open
  // and its held stages arrive after the next search's first one.
  await countSearches(page, { ignoreAbort: true });
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await gate.hold(page);
  await openPalette(page);
  await field(page).fill("rel");
  await showsStage(page, "rel", "TITLES");
  await field(page).fill("relay");
  await showsStage(page, "relay", "TITLES");
  await expect.poll(() => gate.held(page)).toBe(2);
  // Both held searches go on: the replaced one's last two stages reach the browser now.
  await gate.release(page);
  await expect.poll(async () => (await counts(page)).late).toBeGreaterThanOrEqual(2);
  await showsStage(page, "relay", "RANKED");
  // Every option on screen belongs to the current search.
  const queries = await listbox(page)
    .getByRole("option")
    .evaluateAll((options) => options.map((option) => option.getAttribute("data-query")));
  expect(queries.length).toBeGreaterThan(1);
  expect(new Set(queries)).toEqual(new Set(["relay"]));
});

test("the stages render in order, and the ranked results are the search page's", async ({
  page,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await gate.hold(page);
  await openPalette(page);
  await field(page).fill("effect layer");
  await showsStage(page, "effect layer", "TITLES");
  const stages = palette(page).locator(".search-stages li");
  await expect(stages.nth(0)).toHaveAttribute("data-state", "done");
  await expect(stages.nth(1)).toHaveAttribute("data-state", "current");
  await expect(palette(page).locator(".search-hit-snippet")).toHaveCount(0);
  await gate.release(page);
  await showsStage(page, "effect layer", "RANKED");
  await expect(stages.nth(2)).toHaveAttribute("data-state", "done");
  await expect(palette(page).locator(".search-hit-snippet").first()).toBeVisible();
  const ranked = await palette(page)
    .locator(".search-option-hit .search-hit-title")
    .allTextContents();

  // "See all results" opens the search page, whose results begin with the same hits.
  await palette(page)
    .getByRole("option", { name: /^See all \d+\+? results for “effect layer”$/ })
    .click();
  await expect(page).toHaveURL(/\/search\?q=effect%20layer$/);
  await expect(page.getByTestId("title")).toHaveText("Results for “effect layer”");
  const listed = await page.locator(".search-result-title").allTextContents();
  expect(listed.slice(0, ranked.length)).toEqual(ranked);
});

test("the palette works from the keyboard", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  const button = searchLink(page);
  await expect(button).toHaveAttribute("href", "/search");
  await expect(button).toHaveAttribute("aria-keyshortcuts", "Meta+K Control+K /");
  // The hint names the platform's shortcut.
  const mac = await page.evaluate(() => /Mac|iPhone|iPad|iPod/.test(navigator.platform));
  await expect(button.locator("kbd:visible")).toHaveText(mac ? "⌘K" : "Ctrl K");

  for (const shortcut of ["Control+k", "Meta+k", "/"]) {
    await page.keyboard.press(shortcut);
    await expect(palette(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();
  }
  // Opened from the button, Escape gives the focus back to it.
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();

  await page.keyboard.press("/");
  await page.keyboard.type("relay");
  await showsStage(page, "relay", "RANKED");
  // The listbox's options, "See all results" (in the footer, owned by the listbox) last.
  const options = palette(page).getByRole("option");
  const count = await options.count();
  expect(count).toBeGreaterThan(2);
  const activeIs = async (index: number) => {
    const id = await options.nth(index).getAttribute("id");
    await expect(field(page)).toHaveAttribute("aria-activedescendant", id ?? "");
    await expect(options.nth(index)).toHaveAttribute("aria-selected", "true");
  };
  await activeIs(0);
  await page.keyboard.press("ArrowDown");
  await activeIs(1);
  await page.keyboard.press("ArrowUp");
  await activeIs(0);
  await page.keyboard.press("ArrowUp");
  await activeIs(count - 1);
  await page.keyboard.press("Home");
  await activeIs(0);
  await page.keyboard.press("End");
  await activeIs(count - 1);
  await expect(options.nth(count - 1)).toContainText(/See all \d+\+? results/);
  await page.keyboard.press("Home");
  // Enter opens the active hit, on the client.
  const requests = graphqlRequests(page);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await expect(page.getByTestId("title")).toHaveText("Relay");
  expect(requests).toHaveLength(1);

  // `/` in a field is a character, not the shortcut.
  await page.goto("/search");
  await hydrated(page);
  const pageField = page.getByRole("searchbox", { name: "Search the documentation" });
  await pageField.click();
  await page.keyboard.type("a/b");
  await expect(pageField).toHaveValue("a/b");
  await expect(palette(page)).toBeHidden();
});

test("the field's clear button empties the query and keeps the focus in the field", async ({
  page,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await openPalette(page);
  const clear = palette(page).getByRole("button", { name: "Clear search" });
  await expect(clear).toBeHidden();
  await field(page).fill("relay");
  await showsStage(page, "relay", "RANKED");
  await expect(clear).toBeVisible();
  // A 40 px target, once the palette's opening animation (a slight scale) is over.
  await expect
    .poll(async () => {
      const box = await clear.boundingBox();
      return Math.min(box?.width ?? 0, box?.height ?? 0);
    })
    .toBeGreaterThanOrEqual(40);
  await clear.click();
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await expect(clear).toBeHidden();
});

test("the stage bar counts what the palette shows, and no match offers no See all", async ({
  page,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await openPalette(page);
  const count = palette(page).locator(".search-progress-count");
  const seeAll = palette(page).getByRole("option", { name: /^See all/ });
  // Many matches: 8 listed of all of them, and "See all N results" in the footer.
  await field(page).fill("e");
  await showsStage(page, "e", "RANKED");
  await expect(count).toHaveText(/^8 of \d+\+?$/);
  await expect(seeAll).toHaveText(/^See all \d+\+? results for “e”→$/);
  await expect(seeAll).toBeInViewport();
  await expect(listbox(page)).toHaveAttribute("aria-owns", (await seeAll.getAttribute("id")) ?? "");
  // A few: their number.
  await field(page).fill("trusted documents");
  await showsStage(page, "trusted documents", "RANKED");
  await expect(count).toHaveText(/^\d results?$/);
  // None: the message, and nothing to see all of.
  await field(page).fill("zzqqxx");
  await showsStage(page, "zzqqxx", "RANKED");
  await expect(palette(page).getByText("No page matches zzqqxx.")).toBeVisible();
  await expect(seeAll).toHaveCount(0);
});

test("a search with no hits yet says Searching… until it completes, with no key hints", async ({
  page,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await gate.hold(page);
  await openPalette(page);
  const keys = palette(page).locator(".search-keys");
  const count = palette(page).locator(".search-progress-count");
  // The visible line (the status says it too, for a screen reader).
  const searching = palette(page).locator(".search-pending");
  // Its titles match nothing, and its full text is held: still searching.
  const query = fresh("zzqq");
  await field(page).fill(query);
  await showsStage(page, query, "TITLES");
  await expect(searching).toBeVisible();
  // A screen reader hears it too.
  await expect(palette(page).getByRole("status")).toHaveText("Searching…");
  await expect(count).toHaveCount(0);
  await expect(keys).toHaveCount(0);
  await expect(palette(page).getByText(/^No page matches/)).toHaveCount(0);
  // The empty listbox is hidden: not displayed, and not in the accessibility tree.
  await expect(listbox(page)).toHaveCSS("display", "none");
  await expect(palette(page).getByRole("listbox")).toHaveCount(0);
  // Once it completes: no match, and 0 results.
  await gate.release(page);
  await showsStage(page, query, "RANKED");
  await expect(palette(page).getByText(`No page matches ${query}.`)).toBeVisible();
  await expect(count).toHaveText("0 results");
  await expect(palette(page).getByRole("status")).toHaveText(`0 results for ${query}`);
  await expect(searching).toHaveCount(0);
  await expect(keys).toHaveCount(0);
  await expect(listbox(page)).toHaveCSS("display", "none");
  // With options, the key hints, and the listbox.
  await field(page).fill("relay");
  await showsStage(page, "relay", "RANKED");
  await expect(keys).toBeVisible();
  await expect(listbox(page)).toHaveCSS("display", "grid");
  await expect(palette(page).getByRole("listbox")).toBeVisible();
});

test("See all names a number only once it is the search page's", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await gate.hold(page);
  await openPalette(page);
  const count = palette(page).locator(".search-progress-count");
  const seeAll = palette(page).getByRole("option", { name: /^See all/ });
  // "persisted": 1 title match, 10 full-text matches. With the titles alone, no number.
  await field(page).fill("persisted");
  await showsStage(page, "persisted", "TITLES");
  await expect(count).toHaveText("1 result");
  await expect(seeAll).toHaveText("See all results for “persisted”→");
  // The full text: the number of matches /search shows.
  await gate.release(page);
  await showsStage(page, "persisted", "RANKED");
  await expect(count).toHaveText("8 of 10");
  await expect(seeAll).toHaveText("See all 10 results for “persisted”→");
  await seeAll.click();
  await expect(page).toHaveURL(/\/search\?q=persisted$/);
  await expect(page.getByTestId("search-count")).toHaveText("10 results, best first.");
});

test("a failed search says so in the palette, not only to a screen reader", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await page.route("**/graphql", async (route) => {
    if (route.request().headers()["accept"] === "text/event-stream") {
      await route.fulfill({ status: 500, body: "" });
    } else {
      await route.continue();
    }
  });
  await openPalette(page);
  await field(page).fill("relay");
  await expect(
    palette(page).getByText("The search failed. Edit the query to try again."),
  ).toBeVisible();
  await expect(palette(page).getByRole("status")).toHaveText("The search failed.");
  await expect(palette(page).locator(".search-keys")).toHaveCount(0);
});

test("an execution error says the search failed, not 0 results", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  // What the server sends when Subscription.search fails: errors, a null search, then complete.
  const payload = {
    errors: [{ message: "Unexpected error.", path: ["search"] }],
    data: { search: null },
  };
  await page.route("**/graphql", async (route) => {
    if (route.request().headers()["accept"] === "text/event-stream") {
      await route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: `event: next\ndata: ${JSON.stringify(payload)}\n\nevent: complete\ndata:\n\n`,
      });
    } else {
      await route.continue();
    }
  });
  await openPalette(page);
  await field(page).fill("relay");
  await expect(
    palette(page).getByText("The search failed. Edit the query to try again."),
  ).toBeVisible();
  await expect(palette(page).getByRole("status")).toHaveText("The search failed.");
  await expect(palette(page).locator(".search-progress-count")).toHaveCount(0);
});

test("a search that fails after a stage with hits shows only the failure", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  // The real first stage (TITLES, with hits), then an execution error, then complete.
  const failure = {
    errors: [{ message: "Unexpected error.", path: ["search"] }],
    data: { search: null },
  };
  await page.route("**/graphql", async (route) => {
    if (route.request().headers()["accept"] === "text/event-stream") {
      const response = await route.fetch();
      const first = (await response.text())
        .split("\n\n")
        .find((part) => part.startsWith("event: next"));
      await route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: `${first ?? ""}\n\nevent: next\ndata: ${JSON.stringify(failure)}\n\nevent: complete\ndata:\n\n`,
      });
    } else {
      await route.continue();
    }
  });
  await openPalette(page);
  await field(page).fill("relay");
  await expect(
    palette(page).getByText("The search failed. Edit the query to try again."),
  ).toBeVisible();
  await expect(listbox(page).getByRole("option")).toHaveCount(0);
  await expect(palette(page).locator(".search-footer")).toHaveCount(0);
  await expect(palette(page).getByText(/See all/)).toHaveCount(0);
  // Nor does the stage bar count the earlier stage's hits.
  await expect(palette(page).locator(".search-progress-count")).toHaveCount(0);
});

test("Enter, the arrows, Home and End do nothing while an IME composes", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await openPalette(page);
  await field(page).fill("relay");
  await showsStage(page, "relay", "RANKED");
  const options = listbox(page).getByRole("option");
  const first = await options.first().getAttribute("id");
  const composing = (key: string) =>
    field(page).evaluate((input, pressed) => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: pressed,
          bubbles: true,
          cancelable: true,
          isComposing: true,
        }),
      );
    }, key);
  for (const key of ["ArrowDown", "End", "ArrowUp", "Home"]) {
    await composing(key);
    await expect(field(page)).toHaveAttribute("aria-activedescendant", first ?? "");
  }
  // Enter confirms the composition: it opens nothing.
  await composing("Enter");
  await composing("Escape");
  // Safari sends the Enter that confirms a composition with isComposing false and keyCode 229.
  await field(page).evaluate((input) => {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "keyCode", { value: 229 });
    input.dispatchEvent(event);
  });
  await expect(palette(page)).toBeVisible();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
  // Once the composition is over, Enter opens the active hit.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/relay$/);
});

test("the header's Search is a link to /search without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/docs/getting-started");
    await searchLink(page).click();
    await expect(page).toHaveURL(/\/search$/);
    await expect(page.getByTestId("title")).toHaveText("Search the docs");
  } finally {
    await context.close();
  }
});

test("with JavaScript, the Search link opens the palette, and a modified click keeps the link", async ({
  page,
  context,
}) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await searchLink(page).click();
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  // A modified click is the browser's: /search in a new tab, the palette closed.
  const opened = context.waitForEvent("page");
  await searchLink(page).click({ modifiers: ["ControlOrMeta"] });
  const tab = await opened;
  await tab.waitForLoadState();
  expect(new URL(tab.url()).pathname).toBe("/search");
  await tab.close();
  await expect(palette(page)).toBeHidden();
  await expect(page).toHaveURL(/\/docs\/getting-started$/);
});

test("recent searches are kept, shown for an empty query, and cleared", async ({ page }) => {
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await page.evaluate(() => {
    localStorage.removeItem("gratos-recent-searches");
  });
  await openPalette(page);
  await expect(palette(page).getByText("Titles first, then full text")).toBeVisible();
  await field(page).fill("defer");
  await showsStage(page, "defer", "RANKED");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();

  // Kept across a reload, newest first.
  await page.reload();
  await hydrated(page);
  await openPalette(page);
  const recent = palette(page).getByRole("listbox", { name: "Recent searches" });
  await expect(recent.getByRole("option")).toHaveText(["defer"]);
  // Choosing one searches it again.
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue("defer");
  await showsStage(page, "defer", "RANKED");
  await field(page).fill("");
  // Cleared from the keyboard, the focus goes back to the field, not to the page.
  const clear = palette(page).getByRole("button", { name: "Clear the recent searches" });
  await clear.focus();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await expect(recent).toBeHidden();
  await expect(palette(page).getByText("Titles first, then full text")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("gratos-recent-searches"))).toBeNull();
});

test("the palette works with storage blocked, keeping nothing", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage is blocked.", "SecurityError");
      },
    });
  });
  const messages = consoleMessages(page);
  await page.goto("/docs/getting-started");
  await hydrated(page);
  await openPalette(page);
  await field(page).fill("relay");
  await showsStage(page, "relay", "RANKED");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/relay$/);
  await openPalette(page);
  await expect(palette(page).getByRole("listbox", { name: "Recent searches" })).toBeHidden();
  expect(messages.filter((message) => message.startsWith("pageerror"))).toEqual([]);
});

test("/search works without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/search?q=relay");
    await expect(page.getByTestId("title")).toHaveText("Results for “relay”");
    await expect(page.locator(".search-result").first()).toContainText("Relay");
    const box = page.getByRole("searchbox", { name: "Search the documentation" });
    await box.fill("effect layer");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=effect\+layer$/);
    await expect(page.getByTestId("title")).toHaveText("Results for “effect layer”");
    await expect(page.locator(".search-result mark").first()).toBeVisible();
  } finally {
    await context.close();
  }
});

test("/search hydrates without a request, and searches again on the client", async ({ page }) => {
  const requests = graphqlRequests(page);
  const messages = consoleMessages(page);
  await page.goto("/search?q=relay");
  await hydrated(page);
  expect(requests).toEqual([]);
  expect(messages.filter((message) => /hydrat|mismatch|error|warn/i.test(message))).toEqual([]);
  const box = page.getByRole("searchbox", { name: "Search the documentation" });
  await box.fill("subscriptions");
  await box.press("Enter");
  await expect(page.getByTestId("title")).toHaveText("Results for “subscriptions”");
  expect(requests).toHaveLength(1);
  await expect(box).toHaveValue("subscriptions");
});

test.describe("the palette passes axe, and is full-screen on a phone", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [1440, 390] as const) {
      test(`${theme}, ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.addInitScript((value) => {
          try {
            localStorage.setItem("gratos-theme", value);
            localStorage.setItem("gratos-recent-searches", JSON.stringify(["relay", "defer"]));
          } catch {
            // Storage is optional.
          }
        }, theme);
        await page.goto("/docs/getting-started");
        await hydrated(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await openPalette(page);
        if (width === 390) {
          // Once its opening animation is over.
          await expect
            .poll(() => palette(page).boundingBox())
            .toEqual({ x: 0, y: 0, width: 390, height: 844 });
        }
        const check = async () => {
          const results = await new AxeBuilder({ page }).analyze();
          return results.violations
            .filter(
              (violation) => violation.impact === "serious" || violation.impact === "critical",
            )
            .map((violation) => ({
              id: violation.id,
              nodes: violation.nodes.map((node) => node.target.join(" ")).slice(0, 5),
            }));
        };
        // Empty, with recent searches.
        await expect(palette(page).getByRole("listbox", { name: "Recent searches" })).toBeVisible();
        expect(await check()).toEqual([]);
        // With results, every stage in.
        await field(page).fill("relay");
        await showsStage(page, "relay", "RANKED");
        expect(await check()).toEqual([]);
      });
    }
  }
});
