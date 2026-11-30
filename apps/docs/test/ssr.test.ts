// The SSR contract, through the production server build (docs/plan.html D0, "Done when"): a
// document request renders the page with its deferred fragment (a docs page's related pages) and
// every streamed item (the changelog's entries, @stream_connection), and the payloads serialized
// into the HTML (the loader data, decoded) equal what the server sends for the same query over
// /graphql, converted. Two concurrent renders of different pages each get only their own records
// (one Relay environment per request).
import { getRequest } from "relay-runtime";
import type { ConcreteRequest, GraphQLSingularResponse, Variables } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PAGE_SIZE } from "../app/components/changelogEntries.tsx";
import { ACCEPT, cacheKeyOf, readResponse, requestBody } from "../app/relay/fetchGraphQL.ts";
import changelogQuery from "../src/generated/relay/changelogQuery.graphql.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";
import { readIndex } from "../src/services/Content.ts";
import { preloadedOf } from "./support/html.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

const documentOf = async (path: string) => {
  const response = await fetch(`${served.origin}${path}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  return response.text();
};

/** What the server sends for `query` over /graphql, converted. */
const sentFor = async (query: ConcreteRequest, variables: Variables) => {
  const response = await fetch(`${served.origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT },
    body: requestBody(getRequest(query).params, variables),
  });
  // graphql 17's format (D2), which the loader's in-process query asks for too: the serialized
  // payloads equal these only when both are converted from the same format.
  expect(response.headers.get("content-type")).toBe(
    'multipart/mixed; boundary="-"; incrementalSpec=v0.2',
  );
  const payloads: Array<GraphQLSingularResponse> = [];
  await readResponse(response, (payload) => {
    payloads.push(payload);
  });
  return payloads;
};

/** Payloads as JSON text, in a fixed order: timing may interleave the deferred and streamed parts. */
const sorted = (payloads: ReadonlyArray<GraphQLSingularResponse>) =>
  payloads.map((payload) => JSON.stringify(payload)).toSorted();

/** The changelog's first page (its first PAGE_SIZE entries, newest first), as the content index holds them. */
const entries = readIndex().changelog.slice(0, PAGE_SIZE);

describe("a document request", () => {
  it("renders a docs page with its deferred fragment", async () => {
    const html = await documentOf("/docs/relay");
    expect(html).toContain('<h1 data-testid="title">Relay</h1>');
    // The related pages (page_related @defer) are in the HTML, not their fallback.
    expect(html).toContain('data-testid="related"');
    expect(html).not.toContain("-pending");
  });

  it("renders the changelog with every streamed entry", async () => {
    const html = await documentOf("/changelog");
    expect(html).toContain('<h1 data-testid="title">Changelog</h1>');
    // Every entry of the first page, the first from the initial payload and the rest streamed, all
    // in the HTML.
    expect(entries.length).toBeGreaterThan(1);
    expect([...html.matchAll(/data-testid="changelog-entry"/g)]).toHaveLength(entries.length);
    expect(html).not.toContain("-pending");
  });

  it("serializes the payloads the server sent, converted, as one array", async () => {
    const page = await preloadedOf(await documentOf("/docs/relay"), "routes/page");
    expect(page.key).toBe(cacheKeyOf(getRequest(pageQuery).params));
    expect(page.variables).toBe(JSON.stringify({ slug: "relay" }));
    const sentPage = await sentFor(pageQuery, { slug: "relay" });
    // The initial payload, then the deferred related pages.
    expect(sentPage).toHaveLength(2);
    expect(page.payloads.toSorted()).toEqual(sorted(sentPage));

    const changelog = await preloadedOf(await documentOf("/changelog"), "routes/changelog");
    expect(changelog.key).toBe(cacheKeyOf(getRequest(changelogQuery).params));
    expect(changelog.variables).toBe(JSON.stringify({ first: PAGE_SIZE }));
    const sentChangelog = await sentFor(changelogQuery, { first: PAGE_SIZE });
    // The initial payload with the first entry, each other entry streamed on its own, and the
    // deferred page info.
    expect(sentChangelog).toHaveLength(1 + (entries.length - 1) + 1);
    expect(changelog.payloads.toSorted()).toEqual(sorted(sentChangelog));
  });

  it("keeps two concurrent renders apart: each gets only its own records", async () => {
    const [relay, start] = await Promise.all([
      documentOf("/docs/relay"),
      documentOf("/docs/getting-started"),
    ]);
    expect(relay).toContain('data-testid="title">Relay<');
    expect(relay).not.toContain('data-testid="title">Getting started<');
    expect(start).toContain('data-testid="title">Getting started<');
    expect(start).not.toContain('data-testid="title">Relay<');
    const [relayData, startData] = await Promise.all([
      preloadedOf(relay, "routes/page"),
      preloadedOf(start, "routes/page"),
    ]);
    expect(relayData.variables).toBe(JSON.stringify({ slug: "relay" }));
    expect(startData.variables).toBe(JSON.stringify({ slug: "getting-started" }));
    // Each render serialized exactly what a lone request for its page gets.
    expect(relayData.payloads.toSorted()).toEqual(
      sorted(await sentFor(pageQuery, { slug: "relay" })),
    );
    expect(startData.payloads.toSorted()).toEqual(
      sorted(await sentFor(pageQuery, { slug: "getting-started" })),
    );
  });

  it("serves the client's assets from build/client, before React Router", async () => {
    const html = await documentOf("/docs/relay");
    const asset = /\/assets\/entry\.client-[\w-]+\.js/.exec(html)?.[0];
    expect(asset).toBeDefined();
    const response = await fetch(`${served.origin}${asset ?? ""}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect((await fetch(`${served.origin}/no-such-page`)).status).toBe(404);
  });
});
