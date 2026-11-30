// The site's Cache-Control headers (docs/plan.html D8, "Caching"; src/host/caching.ts), on the
// host's routes over the production build: hashed assets a year and immutable, pages and other
// static files a short public cache, and /graphql, /graphql/playground, their SSE streams and the
// healthcheck never cached; a missing asset, an error page and a response that varies by user
// never cached either.
import { readdirSync } from "node:fs";

import { getRequest } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cacheControlFor, IMMUTABLE, NO_STORE, SHORT } from "../src/host/caching.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";
import { appDir, serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

const cacheControl = async (path: string, init?: RequestInit) => {
  const response = await fetch(`${served.origin}${path}`, init);
  // The body is read (or cancelled), so the connection is free for the next request.
  await response.body?.cancel();
  return { status: response.status, cacheControl: response.headers.get("cache-control") };
};

/** A JSON POST to a GraphQL route. */
const graphql = (body: unknown, accept = "application/graphql-response+json") => ({
  method: "POST",
  headers: { "content-type": "application/json", accept },
  body: JSON.stringify(body),
});

const asset = (pattern: RegExp): string => {
  const name = readdirSync(new URL("build/client/assets", appDir)).find((file) =>
    pattern.test(file),
  );
  if (name === undefined) {
    throw new Error(`no asset matches ${String(pattern)}`);
  }
  return `/assets/${name}`;
};

describe("the host's Cache-Control headers", () => {
  it("caches hashed assets for a year, immutable", async () => {
    for (const path of [
      asset(/^entry\.client-.*\.js$/),
      asset(/^site-.*\.css$/),
      asset(/\.woff2$/),
    ]) {
      expect(await cacheControl(path)).toEqual({ status: 200, cacheControl: IMMUTABLE });
    }
  });

  it("never caches a missing asset (an old tab's renamed chunk)", async () => {
    expect(await cacheControl("/assets/page-Gone1234.js")).toEqual({
      status: 404,
      cacheControl: NO_STORE,
    });
  });

  it("gives pages and other static files a short public cache", async () => {
    for (const path of ["/", "/docs/relay", "/changelog", "/search?q=relay", "/favicon.svg"]) {
      expect(await cacheControl(path)).toEqual({ status: 200, cacheControl: SHORT });
    }
  });

  it("never caches a page that is not found", async () => {
    expect(await cacheControl("/docs/no-such-page")).toEqual({
      status: 404,
      cacheControl: NO_STORE,
    });
  });

  it("never caches /graphql, its SSE streams, /graphql/playground or the healthcheck", async () => {
    const query = getRequest(searchQuery).params;
    expect(
      await cacheControl(
        "/graphql",
        graphql({ documentId: query.id, operationName: query.name, variables: { query: "x" } }),
      ),
    ).toEqual({ status: 200, cacheControl: NO_STORE });
    // A refused request too.
    expect(await cacheControl("/graphql", graphql({ query: "{ __typename }" }))).toEqual({
      status: 400,
      cacheControl: NO_STORE,
    });
    const subscription = getRequest(searchPaletteSubscription).params;
    expect(
      await cacheControl(
        "/graphql",
        graphql(
          {
            documentId: subscription.id,
            operationName: subscription.name,
            variables: { query: "relay" },
          },
          "text/event-stream",
        ),
      ),
    ).toEqual({ status: 200, cacheControl: NO_STORE });
    expect(await cacheControl("/graphql/playground", graphql({ query: "{ __typename }" }))).toEqual(
      { status: 200, cacheControl: NO_STORE },
    );
    expect(await cacheControl("/healthz")).toEqual({ status: 200, cacheControl: NO_STORE });
  });

  it("keeps the header React Router sets, and never caches its reload answer", async () => {
    // A manifest request for another build's version: 204 with X-Remix-Reload-Document.
    expect(await cacheControl("/__manifest?paths=%2Fchangelog&version=0000")).toEqual({
      status: 204,
      cacheControl: NO_STORE,
    });
  });
});

describe("cacheControlFor", () => {
  it("never caches a response that varies by user, or any method but GET and HEAD", () => {
    expect(cacheControlFor("GET", "/docs/relay", 200, { "set-cookie": "a=b" })).toBe(NO_STORE);
    expect(cacheControlFor("GET", "/docs/relay", 200, { vary: "Accept, Cookie" })).toBe(NO_STORE);
    expect(cacheControlFor("POST", "/docs/relay", 200, {})).toBe(NO_STORE);
    expect(cacheControlFor("HEAD", "/docs/relay", 200, {})).toBe(SHORT);
    expect(cacheControlFor("HEAD", "/assets/x-1.js", 200, {})).toBe(IMMUTABLE);
  });

  it("overrides what a GraphQL route set, and keeps what another route set", () => {
    expect(cacheControlFor("POST", "/graphql", 200, { "cache-control": "no-cache" })).toBe(
      NO_STORE,
    );
    expect(
      cacheControlFor("GET", "/__manifest", 200, { "cache-control": "public, max-age=5" }),
    ).toBe("public, max-age=5");
  });
});
