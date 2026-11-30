// The SSR contract, through the production server build (docs/plan.html D0, "Done when"): a
// document request renders the page with its deferred fragment and every streamed item, and the
// payloads serialized into the HTML (the loader data, decoded) equal what the server sends for
// the same query over /graphql, converted. Two concurrent renders of different pages each get
// only their own records (one Relay environment per request).
import { getRequest } from "relay-runtime";
import type { GraphQLSingularResponse } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ACCEPT, cacheKeyOf, readResponse, requestBody } from "../app/relay/fetchGraphQL.ts";
import demoQuery from "../src/generated/relay/demoQuery.graphql.ts";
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

/** What the server sends for demoQuery over /graphql, converted. */
const sentFor = async (slug: string) => {
  const response = await fetch(`${served.origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT },
    body: requestBody(getRequest(demoQuery).params, { slug }),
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

describe("a document request", () => {
  it("renders the page, its deferred fragment and every streamed item", async () => {
    const html = await documentOf("/demo/relay");
    expect(html).toContain('<h1 data-testid="title">Relay</h1>');
    expect(html).toContain('<span data-testid="reading-time">1 min read</span>');
    expect(html).toContain("<strong>Node</strong>: <!-- -->Every record has a global id");
    expect(html).toContain("<strong>Defer</strong>: <!-- -->Slow fields arrive after");
    expect(html).toContain('<small data-testid="section-detail">/demo/relay#section-1</small>');
    expect(html).toContain('<small data-testid="section-detail">/demo/relay#section-2</small>');
    // Nothing was left pending: no Suspense fallback is in the HTML.
    expect(html).not.toContain("-pending");
  });

  it("serializes the payloads the server sent, converted, as one array", async () => {
    const preloaded = await preloadedOf(await documentOf("/demo/relay"));
    expect(preloaded.key).toBe(cacheKeyOf(getRequest(demoQuery).params));
    expect(preloaded.variables).toBe(JSON.stringify({ slug: "relay" }));
    const sent = await sentFor("relay");
    // The initial payload, the deferred reading time, two streamed sections, two details.
    expect(sent).toHaveLength(6);
    expect(preloaded.payloads.toSorted()).toEqual(sorted(sent));
  });

  it("keeps two concurrent renders apart: each gets only its own records", async () => {
    const [relay, start] = await Promise.all([
      documentOf("/demo/relay"),
      documentOf("/demo/getting-started"),
    ]);
    expect(relay).toContain('data-testid="title">Relay<');
    expect(relay).not.toContain("Getting started</h1>");
    expect(relay).not.toContain("<strong>Install</strong>");
    expect(start).toContain('data-testid="title">Getting started<');
    expect(start).toContain("<strong>Install</strong>");
    expect(start).not.toContain("<strong>Node</strong>");
    const [relayData, startData] = await Promise.all([preloadedOf(relay), preloadedOf(start)]);
    expect(JSON.stringify(relayData)).not.toContain("getting-started");
    expect(JSON.stringify(startData)).not.toContain("/demo/relay");
    expect(startData.payloads.toSorted()).toEqual(sorted(await sentFor("getting-started")));
  });

  it("serves the client's assets from build/client, before React Router", async () => {
    const html = await documentOf("/demo/relay");
    const asset = /\/assets\/entry\.client-[\w-]+\.js/.exec(html)?.[0];
    expect(asset).toBeDefined();
    const response = await fetch(`${served.origin}${asset ?? ""}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect((await fetch(`${served.origin}/no-such-page`)).status).toBe(404);
  });
});
