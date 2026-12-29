// The site's Cache-Control headers (docs/plan.html D8, "Caching"; src/host/caching.ts), on the
// host's routes over the production build: hashed assets a year and immutable, `/favicon.svg` a
// short public cache (60 s), HTML pages, React Router `.data` responses and `/docs/<slug>.md`
// `no-cache` (revalidated on every use so nothing outlives a deploy; `.md` keeps its weak ETag
// for 304), and /graphql, /graphql/playground, their SSE streams and the healthcheck never
// cached; a missing asset, an error page and a response that varies by user never cached either.
import { readdirSync } from "node:fs";

import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { getRequest } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cacheControlFor,
  cachingMiddleware,
  IMMUTABLE,
  NO_CACHE,
  NO_STORE,
  SHORT,
} from "../src/host/caching.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";
import { appDir, serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";
import { SECURITY_HEADERS, securityMiddleware } from "../src/host/security.ts";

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
  it("caches hashed assets for a year, immutable (GET, HEAD and 304)", async () => {
    for (const path of [
      asset(/^entry\.client-.*\.js$/),
      asset(/^site-.*\.css$/),
      asset(/\.woff2$/),
    ]) {
      expect(await cacheControl(path)).toEqual({ status: 200, cacheControl: IMMUTABLE });
      expect(await cacheControl(path, { method: "HEAD" })).toEqual({
        status: 200,
        cacheControl: IMMUTABLE,
      });
    }
    const entry = asset(/^entry\.client-.*\.js$/);
    const first = await fetch(`${served.origin}${entry}`);
    await first.body?.cancel();
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    expect(await cacheControl(entry, { headers: { "if-none-match": etag ?? "" } })).toEqual({
      status: 304,
      cacheControl: IMMUTABLE,
    });
  });

  it("never caches a missing asset (an old tab's renamed chunk)", async () => {
    expect(await cacheControl("/assets/page-Gone1234.js")).toEqual({
      status: 404,
      cacheControl: NO_STORE,
    });
  });

  it("revalidates HTML pages on every use (GET and HEAD)", async () => {
    for (const path of [
      "/",
      "/docs/relay",
      "/changelog",
      "/license",
      "/search?q=relay",
      "/playground",
      "/compile",
    ]) {
      expect(await cacheControl(path), `GET ${path}`).toEqual({
        status: 200,
        cacheControl: NO_CACHE,
      });
      expect(await cacheControl(path, { method: "HEAD" }), `HEAD ${path}`).toEqual({
        status: 200,
        cacheControl: NO_CACHE,
      });
    }
  });

  it("revalidates React Router .data responses on every use (GET and HEAD)", async () => {
    for (const path of ["/docs/relay.data", "/changelog.data", "/search.data?q=relay"]) {
      expect(await cacheControl(path), `GET ${path}`).toEqual({
        status: 200,
        cacheControl: NO_CACHE,
      });
      expect(await cacheControl(path, { method: "HEAD" }), `HEAD ${path}`).toEqual({
        status: 200,
        cacheControl: NO_CACHE,
      });
    }
  });

  it("revalidates /docs/<slug>.md on every use, keeping its weak ETag for 304", async () => {
    const path = "/docs/relay.md";
    expect(await cacheControl(path), `GET ${path}`).toEqual({
      status: 200,
      cacheControl: NO_CACHE,
    });
    expect(await cacheControl(path, { method: "HEAD" }), `HEAD ${path}`).toEqual({
      status: 200,
      cacheControl: NO_CACHE,
    });
    const first = await fetch(`${served.origin}${path}`);
    await first.body?.cancel();
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    expect(
      await cacheControl(path, { headers: { "if-none-match": etag ?? "" } }),
      `304 ${path}`,
    ).toEqual({
      status: 304,
      cacheControl: NO_CACHE,
    });
  });

  it("keeps /favicon.svg on a 60 s public cache (GET, HEAD and 304)", async () => {
    const path = "/favicon.svg";
    expect(await cacheControl(path), `GET ${path}`).toEqual({
      status: 200,
      cacheControl: SHORT,
    });
    expect(await cacheControl(path, { method: "HEAD" }), `HEAD ${path}`).toEqual({
      status: 200,
      cacheControl: SHORT,
    });
    expect(await cacheControl(`${path}?v=1`), `GET ${path}?v=1`).toEqual({
      status: 200,
      cacheControl: SHORT,
    });
    const first = await fetch(`${served.origin}${path}`);
    await first.body?.cancel();
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    expect(
      await cacheControl(path, { headers: { "if-none-match": etag ?? "" } }),
      `304 ${path}`,
    ).toEqual({
      status: 304,
      cacheControl: SHORT,
    });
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

  it("serves no route manifest: every route is in the page's (routeDiscovery initial)", async () => {
    // With lazy route discovery, React Router answered this with a 204 reload for another build.
    expect(await cacheControl("/__manifest?paths=%2Fchangelog&version=0000")).toEqual({
      status: 404,
      cacheControl: NO_STORE,
    });
  });
});

describe("the host's other answers", () => {
  it("gives every response the security headers", async () => {
    for (const [path, init] of [
      ["/docs/relay", {}],
      [asset(/^entry\.client-.*\.js$/), {}],
      ["/nope", {}],
      ["/graphql/playground", graphql({ query: "{ __typename }" })],
    ] as const) {
      const { headers } = await fetch(`${served.origin}${path}`, init);
      expect(
        Object.keys(SECURITY_HEADERS).map((name) => [name, headers.get(name)]),
        path,
      ).toEqual(Object.entries(SECURITY_HEADERS));
    }
  });

  it("answers a path too long for a file name with a 404", async () => {
    for (const path of [`/${"a".repeat(300)}`, `/${"a/".repeat(3000)}`]) {
      expect((await cacheControl(path)).status).toBe(404);
    }
    // A long query string leaves the file it follows as it is.
    expect((await cacheControl(`/favicon.svg?${"a".repeat(300)}`)).status).toBe(200);
  });
});

describe("cacheControlFor", () => {
  it("never caches a response that varies by user, or any method but GET and HEAD", () => {
    expect(cacheControlFor("GET", "/docs/relay", 200, { "set-cookie": "a=b" })).toBe(NO_STORE);
    expect(cacheControlFor("GET", "/docs/relay", 200, { vary: "Accept, Cookie" })).toBe(NO_STORE);
    expect(cacheControlFor("POST", "/docs/relay", 200, {})).toBe(NO_STORE);
    expect(cacheControlFor("GET", "/docs/relay", 200, {})).toBe(NO_CACHE);
    expect(cacheControlFor("HEAD", "/docs/relay", 200, {})).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/docs/relay.data", 200, {})).toBe(NO_CACHE);
    expect(cacheControlFor("HEAD", "/docs/relay.data", 200, {})).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/docs/relay.md", 200, { etag: 'W/"1"' })).toBe(NO_CACHE);
    expect(cacheControlFor("HEAD", "/docs/relay.md", 200, { etag: 'W/"1"' })).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/favicon.svg", 200, {})).toBe(SHORT);
    expect(cacheControlFor("HEAD", "/favicon.svg", 200, { etag: 'W/"1"' })).toBe(SHORT);
    expect(cacheControlFor("HEAD", "/assets/x-1.js", 200, {})).toBe(IMMUTABLE);
  });

  it("keeps pages and .data on no-cache even when a response carries an ETag", () => {
    expect(cacheControlFor("GET", "/docs/relay", 200, { etag: 'W/"1"' })).toBe(NO_CACHE);
    expect(cacheControlFor("HEAD", "/docs/relay", 200, { etag: '"1"' })).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/docs/relay.data", 200, { etag: 'W/"1"' })).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/docs/relay.data", 304, { etag: '"1"' })).toBe(NO_CACHE);
  });

  it("gives a 304 its 200's header, and a 206 or an error none", () => {
    expect(cacheControlFor("GET", "/assets/x-1.js", 304, {})).toBe(IMMUTABLE);
    expect(cacheControlFor("GET", "/favicon.svg", 304, {})).toBe(SHORT);
    expect(cacheControlFor("GET", "/docs/relay.md", 304, { etag: 'W/"1"' })).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/docs/relay", 304, {})).toBe(NO_CACHE);
    expect(cacheControlFor("GET", "/favicon.svg", 404, {})).toBe(NO_STORE);
    expect(cacheControlFor("GET", "/assets/x-1.js", 206, {})).toBe(NO_STORE);
    expect(cacheControlFor("GET", "/assets/x-1.js", 404, {})).toBe(NO_STORE);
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

/**
 * A page that sets a cookie, as documentRoute answers it: HttpServerResponse.fromWeb(React Router's
 * Response), which moves Set-Cookie out of the headers into response.cookies.
 */
const withCookie = (extra: Readonly<Record<string, string>> = {}) =>
  Effect.succeed(
    HttpServerResponse.fromWeb(
      new Response("<!doctype html>", {
        headers: { "content-type": "text/html", "set-cookie": "session=1; Path=/", ...extra },
      }),
    ),
  );

/** A page or `.data` response carrying an ETag, to verify cachingMiddleware never treats it as a 60 s static file. */
const withEtag = (contentType: string) =>
  Effect.succeed(
    HttpServerResponse.text("ok", {
      headers: { "content-type": contentType, etag: '"v1"' },
    }),
  );

describe("securityMiddleware", () => {
  it("covers the answer Effect makes for a route that failed", async () => {
    const { handler, dispose } = HttpRouter.toWebHandler(
      Layer.mergeAll(
        securityMiddleware,
        HttpRouter.add("GET", "/healthz", Effect.die(new Error("no build"))),
      ),
      { disableLogger: true },
    );
    try {
      const { status, headers } = await handler(new Request("http://localhost/healthz"));
      expect(status).toBe(500);
      expect(Object.fromEntries(headers)).toMatchObject(SECURITY_HEADERS);
    } finally {
      await dispose();
    }
  });
});

describe("cachingMiddleware", () => {
  it("never caches a response that sets a cookie, as a Web Response converted by fromWeb", async () => {
    const { handler, dispose } = HttpRouter.toWebHandler(
      Layer.mergeAll(
        cachingMiddleware,
        HttpRouter.add("GET", "/docs/page", withCookie()),
        HttpRouter.add(
          "GET",
          "/docs/cached",
          withCookie({ "cache-control": "public, max-age=600" }),
        ),
        HttpRouter.add("GET", "/assets/x-1.js", withCookie()),
      ),
      { disableLogger: true },
    );
    try {
      for (const path of ["/docs/page", "/docs/cached", "/assets/x-1.js"]) {
        const response = await handler(new Request(`http://localhost${path}`));
        expect(response.headers.get("set-cookie")).toBe("session=1; Path=/");
        expect({ path, cacheControl: response.headers.get("cache-control") }).toEqual({
          path,
          cacheControl: NO_STORE,
        });
      }
    } finally {
      await dispose();
    }
  });

  it("gives a page or .data response with an ETag no-cache rather than the 60 s cache", async () => {
    const { handler, dispose } = HttpRouter.toWebHandler(
      Layer.mergeAll(
        cachingMiddleware,
        HttpRouter.add("GET", "/docs/page", withEtag("text/html; charset=utf-8")),
        HttpRouter.add("GET", "/docs/page.data", withEtag("text/x-script")),
      ),
      { disableLogger: true },
    );
    try {
      for (const path of ["/docs/page", "/docs/page.data"]) {
        const response = await handler(new Request(`http://localhost${path}`));
        expect({
          path,
          etag: response.headers.get("etag"),
          cacheControl: response.headers.get("cache-control"),
        }).toEqual({
          path,
          etag: 'W/"v1"',
          cacheControl: NO_CACHE,
        });
      }
    } finally {
      await dispose();
    }
  });
});
