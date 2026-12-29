// Search on the server (docs/plan.html D6, "Done when"): the index (its documents, terms, scores
// and snippets); Subscription.search's stages, in order, the last equal to Query.search's result;
// and the cancellation path: with the test SearchIndex holding each search's second stage, every
// replaced subscription's resolver sees the client leave within 1 s of its abort. Both operations
// are sent as the app sends them, by their persisted ids.
import { getRequest } from "relay-runtime";
import type { RequestParameters } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HIT_LIMIT as PALETTE_HIT_LIMIT } from "../app/search/session.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";
import { readIndex } from "../src/services/Content.ts";
import type { PageRow } from "../src/services/Content.ts";
import {
  buildDocuments,
  documentsOf,
  HIT_LIMIT,
  MAX_QUERY_LENGTH,
  MAX_TERMS,
  proseOf,
  searchStages,
  snippetOf,
  termsOf,
} from "../src/services/SearchIndex.ts";
import { preloadedOf } from "./support/html.ts";
import { serve, until } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const page = (html: string, extra: Partial<PageRow> = {}): PageRow => ({
  slug: "sample",
  title: "Sample page",
  description: "",
  section: "guides",
  html,
  headings: [],
  samples: [],
  related: [],
  previous: null,
  next: null,
  ...extra,
});

/** A hit's document. */
const key = (hit: { slug: string; anchor: string | null }) => `${hit.slug}#${hit.anchor}`;

describe("the index", () => {
  it("reads a page's prose: no code sample or code block, inline code kept, entities decoded", () => {
    expect(
      proseOf(
        '<p>Use <code>@gqlType</code> &amp; <a href="#x">friends</a>.</p><figure class="code-sample"><pre>class A {}</pre></figure><pre><code>npm i</code></pre><p>Done&#39;s end.</p>',
      ),
    ).toBe("Use @gqlType & friends. Done's end.");
  });

  it("splits a page into its introduction and one document per h2 or h3", () => {
    const documents = documentsOf(
      page(
        '<p>Intro.</p><h2 id="one"><a class="anchor" href="#one">First &amp; one</a></h2><p>Body one.</p><h3 id="two">Second</h3><p>Body two.</p>',
      ),
      "Guides",
      10,
    );
    expect(
      documents.map(({ anchor, title, text, order, section }) => ({
        anchor,
        title,
        text,
        order,
        section,
      })),
    ).toEqual([
      { anchor: null, title: "Sample page", text: "Intro.", order: 10, section: "Guides" },
      { anchor: "one", title: "First & one", text: "Body one.", order: 11, section: "Guides" },
      { anchor: "two", title: "Second", text: "Body two.", order: 12, section: "Guides" },
    ]);
  });

  it("reads at most 8 terms, each once, from at most 200 characters", () => {
    expect(termsOf("  Relay  relay SSR ")).toEqual(["relay", "ssr"]);
    expect(termsOf("a b c d e f g h i j")).toHaveLength(MAX_TERMS);
    expect(termsOf(`${"x".repeat(199)} tail`)).toEqual(["x".repeat(199)]);
    expect(termsOf("   ")).toEqual([]);
  });

  it("escapes a snippet's text, and marks every term in it", () => {
    const [document] = documentsOf(
      page("<p>Never &lt;script&gt;alert(1)&lt;/script&gt; in Relay &amp; co: relay twice.</p>"),
      "Guides",
      0,
    );
    if (document === undefined) {
      throw new Error("no document");
    }
    const snippet = snippetOf(document, termsOf("relay"), "relay");
    expect(snippet).toBe(
      "Never &lt;script&gt;alert(1)&lt;/script&gt; in <mark>Relay</mark> &amp; co: <mark>relay</mark> twice.",
    );
  });

  it("cuts a long snippet at word boundaries around the first match", () => {
    const words = Array.from({ length: 80 }, (_, index) => `word${index}`);
    words[40] = "needle";
    const [document] = documentsOf(page(`<p>${words.join(" ")}</p>`), "Guides", 0);
    if (document === undefined) {
      throw new Error("no document");
    }
    const snippet = snippetOf(document, ["needle"], "needle") ?? "";
    expect(snippet.startsWith("…word")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet).toContain("<mark>needle</mark>");
    expect(snippet.replaceAll(/<\/?mark>/g, "").length).toBeLessThanOrEqual(170);
  });

  it("ranks by the terms it reads alone: a ninth term changes no score and no order", () => {
    const words = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
    const documents = [
      ...documentsOf(
        page("<p>Body.</p>", { slug: "reversed", title: words.toReversed().join(" ") }),
        "Guides",
        0,
      ),
      ...documentsOf(page("<p>Body.</p>", { slug: "phrase", title: words.join(" ") }), "Guides", 1),
    ];
    const ranked = searchStages(documents).ranked;
    const scores = (query: string) => ranked(query).map((hit) => [hit.slug, hit.score]);
    const eight = scores(words.join(" "));
    // The title that holds the phrase of the 8 terms read ranks first.
    expect(eight.map(([slug]) => slug)).toEqual(["phrase", "reversed"]);
    expect(scores(`${words.join(" ")} nine`)).toEqual(eight);
    // A repeated term is no new term: the phrase keeps it, and still ends before the ninth.
    expect(scores(`${words.join(" ")} one nine`)).toEqual(scores(`${words.join(" ")} one`));
  });

  const index = readIndex();
  const stages = searchStages(buildDocuments(index.pages, index.sections));

  it("ranks a page whose title is the query first, and keeps the stages consistent", () => {
    const titles = stages.titles("relay");
    const fullText = stages.fullText("relay");
    const ranked = stages.ranked("relay");
    expect(ranked[0]).toMatchObject({ slug: "relay", anchor: null, title: "Relay" });
    // The title matches lead the full-text stage, which the ranked one reorders.
    expect(fullText.slice(0, titles.length)).toEqual(titles);
    expect(ranked.map(key).toSorted()).toEqual(fullText.map(key).toSorted());
    expect(ranked.every((hit) => hit.score !== null && hit.snippet !== null)).toBe(true);
    expect(fullText.every((hit) => hit.score === null && hit.snippet === null)).toBe(true);
  });

  it("holds as many hits as the palette says a full stage holds", () => {
    expect(PALETTE_HIT_LIMIT).toBe(HIT_LIMIT);
  });

  it("matches every term, as a substring, so a half-typed word matches", () => {
    expect(stages.ranked("subscr").length).toBeGreaterThan(0);
    expect(stages.ranked("relay zzzqqq")).toEqual([]);
    expect(stages.ranked("")).toEqual([]);
    expect(stages.ranked("e").length).toBe(HIT_LIMIT);
  });

  it("returns snippets with no markup but <mark>, over every page", () => {
    for (const query of ["relay", "effect layer", "defer", "a", "<script>", "&"]) {
      for (const hit of stages.ranked(query)) {
        expect(hit.snippet?.replaceAll(/<\/?mark>/g, "")).not.toMatch(/[<>]/);
      }
    }
  });
});

interface Event {
  readonly event: string;
  readonly data: string;
}

/** Reads an SSE body's events as they arrive. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Event> {
  const decoder = new TextDecoder();
  let buffer = "";
  const reader = body.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let event = "message";
        const data: Array<string> = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) {
            event = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            data.push(line.slice(5).trim());
          }
        }
        if (data.length > 0 || event !== "message") {
          yield { event, data: data.join("\n") };
        }
        end = buffer.indexOf("\n\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

const SUBSCRIPTION: RequestParameters = getRequest(searchPaletteSubscription).params;
const QUERY: RequestParameters = getRequest(searchQuery).params;

interface Results {
  readonly query: string;
  readonly stage?: string;
  readonly hits: ReadonlyArray<{
    readonly title: string;
    readonly pageTitle: string;
    readonly section: string;
    readonly url: string;
    readonly snippet: string | null;
  }>;
}

const resultsOf = (data: string): Results => {
  const body: unknown = JSON.parse(data);
  if (
    typeof body === "object" &&
    body !== null &&
    "data" in body &&
    typeof body.data === "object" &&
    body.data !== null &&
    "search" in body.data
  ) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the test's own wire shape.
    return body.data.search as Results;
  }
  throw new Error(`not a search result: ${data}`);
};

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  served.gate.release();
  await served.close();
});

/** Subscribes to Subscription.search for `query`, by its persisted id. */
const subscribe = (query: string, signal?: AbortSignal) =>
  fetch(`${served.origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({
      documentId: SUBSCRIPTION.id,
      operationName: SUBSCRIPTION.name,
      variables: { query },
    }),
    signal: signal ?? null,
  });

/** Every stage `query`'s subscription sends, then `complete`. */
const allStages = async (query: string) => {
  const response = await subscribe(query);
  expect(response.status).toBe(200);
  if (response.body === null) {
    throw new Error("no body");
  }
  const stages: Array<Results> = [];
  let completed = false;
  for await (const event of events(response.body)) {
    if (event.event === "next") {
      stages.push(resultsOf(event.data));
    } else if (event.event === "complete") {
      completed = true;
    }
  }
  return { stages, completed };
};

describe("Subscription.search", () => {
  it.each(["relay", "effect layer", "defer stream", "nothing matches this"])(
    "sends %j's stages in order, the last equal to Query.search's result",
    async (query) => {
      const { stages, completed } = await allStages(query);
      expect(completed).toBe(true);
      expect(stages.map((stage) => stage.stage)).toEqual(["TITLES", "FULL_TEXT", "RANKED"]);
      expect(stages.every((stage) => stage.query === query)).toBe(true);

      const response = await fetch(`${served.origin}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          documentId: QUERY.id,
          operationName: QUERY.name,
          variables: { query },
        }),
      });
      expect(response.status).toBe(200);
      const plain = resultsOf(await response.text());
      const last = stages.at(-1);
      expect(last?.hits).toEqual(plain.hits);
      expect(last?.query).toBe(plain.query);
    },
  );

  it("echoes a 20,200-character query cut to 200, in every stage and in Query.search", async () => {
    const long = `relay ${"x".repeat(20_194)}`;
    const capped = long.slice(0, MAX_QUERY_LENGTH);
    const { stages, completed } = await allStages(long);
    expect(completed).toBe(true);
    expect(stages.map((stage) => stage.query)).toEqual([capped, capped, capped]);
    const response = await fetch(`${served.origin}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        documentId: QUERY.id,
        operationName: QUERY.name,
        variables: { query: long },
      }),
    });
    expect(resultsOf(await response.text()).query).toBe(capped);
  });

  it("echoes 199 characters and an emoji as the 199 characters, never half the emoji", async () => {
    const typed = `${"a".repeat(199)}😀`;
    const capped = "a".repeat(199);
    const { stages, completed } = await allStages(typed);
    expect(completed).toBe(true);
    expect(stages.map((stage) => stage.query)).toEqual([capped, capped, capped]);
    const response = await fetch(`${served.origin}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        documentId: QUERY.id,
        operationName: QUERY.name,
        variables: { query: typed },
      }),
    });
    expect(resultsOf(await response.text()).query).toBe(capped);
  });

  it("records how each search ended", async () => {
    await allStages("probe me");
    expect(served.probe.ends().filter((end) => end.detail === "probe me")).toEqual([
      { field: "Subscription.search", end: "success", detail: "probe me" },
    ]);
  });

  it("aborts every replaced search: its resolver sees the client leave within 1 s", async () => {
    // The test SearchIndex holds every search's second stage, so each keystroke arrives first.
    served.gate.hold();
    const typed = ["s", "se", "ser", "serv", "serve"];
    const ended = (query: string) =>
      served.probe
        .ends()
        .find((end) => end.field === "Subscription.search" && end.detail === query);
    let previous: { query: string; controller: AbortController } | undefined;
    const delays: Array<number> = [];
    try {
      for (const query of typed) {
        if (previous !== undefined) {
          // The browser's order: the previous search is aborted, then the next one starts.
          const aborted = performance.now();
          previous.controller.abort();
          const { query: before } = previous;
          const end = await until(() => ended(before), {
            timeoutMs: 1000,
            message: `${before}: no abort seen within 1 s`,
          });
          delays.push(performance.now() - aborted);
          expect(end.end).toBe("client");
        }
        const controller = new AbortController();
        const response = await subscribe(query, controller.signal);
        if (response.body === null) {
          throw new Error("no body");
        }
        const reader = events(response.body);
        // Its first stage arrives at once; its second is held.
        const first = await reader.next();
        expect(first.done).toBe(false);
        expect(first.value?.event).toBe("next");
        expect(resultsOf(first.value?.data ?? "").stage).toBe("TITLES");
        await until(() => (served.gate.held() === 1 ? true : undefined), {
          message: `${query}: its second stage was never held`,
        });
        expect(ended(query)).toBeUndefined();
        previous = { query, controller };
        // Keep reading in the background, as the browser does, until the abort.
        void (async () => {
          try {
            for await (const _ of reader) {
              // Drain.
            }
          } catch {
            // Aborted.
          }
        })();
      }
      // The last search is never replaced: released, it completes.
      served.gate.release();
      await until(() => ended("serve"), { message: "the last search never ended" });
      expect(ended("serve")?.end).toBe("success");
      expect(delays).toHaveLength(typed.length - 1);
      expect(delays.every((delay) => delay < 1000)).toBe(true);
      expect(served.gate.held()).toBe(0);
    } finally {
      served.gate.release();
    }
  });

  it("aborts a replaced search even when the next request reaches the server first", async () => {
    served.gate.hold();
    try {
      const first = new AbortController();
      const response = await subscribe("first", first.signal);
      const reader = events(response.body ?? new ReadableStream());
      await reader.next();
      await until(() => (served.gate.held() === 1 ? true : undefined));
      // The next search starts before the previous one's cancellation is sent.
      const second = await subscribe("second");
      const secondReader = events(second.body ?? new ReadableStream());
      await secondReader.next();
      await until(() => (served.gate.held() === 2 ? true : undefined));
      const aborted = performance.now();
      first.abort();
      const end = await until(
        () => served.probe.ends().find((candidate) => candidate.detail === "first"),
        { timeoutMs: 1000, message: "first: no abort seen within 1 s" },
      );
      expect(end.end).toBe("client");
      expect(performance.now() - aborted).toBeLessThan(1000);
      served.gate.release();
      for await (const _ of secondReader) {
        // To its end.
      }
      expect(served.probe.ends().find((candidate) => candidate.detail === "second")?.end).toBe(
        "success",
      );
    } finally {
      served.gate.release();
    }
  });
});

describe("the search page", () => {
  it("renders Query.search's results through SSR, in a GET form that works without JavaScript", async () => {
    const response = await fetch(`${served.origin}/search?q=${encodeURIComponent("effect layer")}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toMatch(/<form [^>]*action="\/search" method="get">/);
    expect(html).toContain('name="q"');
    expect(html).toContain('value="effect layer"');
    expect(html).toContain("<title>effect layer: search · Gratos</title>");
    // The best hit, linked, with its snippet's marks.
    expect(html).toContain('href="/docs/effect-layer"');
    expect(html).toMatch(/<mark>effect<\/mark>/i);
    // The loader's payloads are serialized for the hydration, which fetches nothing.
    const preloaded = await preloadedOf(html, "routes/search");
    expect(preloaded.variables).toBe(JSON.stringify({ query: "effect layer" }));
    expect(preloaded.payloads.length).toBeGreaterThan(0);
    expect(html).not.toContain("search-none");
  });

  it("says so when no page matches", async () => {
    const html = await (await fetch(`${served.origin}/search?q=zzqqxx`)).text();
    expect(html).toContain('<p data-testid="search-none">No page matches.</p>');
  });

  it("renders the form alone for no query", async () => {
    const html = await (await fetch(`${served.origin}/search`)).text();
    expect(html).toContain('<h1 data-testid="title">Search</h1>');
    expect(html).not.toContain("search-none");
  });
});
