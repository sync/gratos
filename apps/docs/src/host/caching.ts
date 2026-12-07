// The site's Cache-Control headers (docs/plan.html D8, "Caching"). Railway's edge is not a CDN:
// these headers are what browsers (and a CDN, if one is ever put in front) cache by.
//
// - /graphql, /graphql/playground (and their SSE streams), the healthcheck and the test routes:
//   no-store, always, whatever the route set (the core sends `no-cache` on a stream).
// - A response that varies by request or user (it sets a cookie, or says it varies on one):
//   no-store, before any other rule (an asset's, or a header the route set). An Effect response
//   keeps its cookies apart from its headers (HttpServerResponse.fromWeb moves a Web Response's
//   Set-Cookie into `cookies`), so both are checked.
// - Hashed build assets (/assets/*, answered 200 or 304 to GET/HEAD): a year, immutable. A missing
//   one (an old tab asking for a chunk a deploy removed) is never cached.
// - Anything else that set its own header keeps it.
// - Other static files (answered 200 or 304 to GET/HEAD, identified by the ETag HttpStaticServer
//   sets — /favicon.svg, /docs/<slug>.md): a short public cache (60 s).
// - Pages (HTML documents) and React Router's `.data` responses (answered 200 to GET/HEAD, no
//   ETag): `no-cache`, so a browser may store them but must revalidate before reuse and never
//   keeps a page from the previous build after a deploy. Any other status or method gets no-store.
// - A 304 (the static files' revalidation) gets its 200's header: immutable for an asset, the
//   short cache for another static file.
//
// It also gives every static file's answer (any response with an ETag: only HttpStaticServer sets
// one) a weak ETag and `Vary: Accept-Encoding` (docs/plan.html "A compile playground", P2). The
// pages handler compresses its 200s (HttpMiddleware.compression, src/host/app.ts), which weakens a
// compressed answer's tag and varies it on Accept-Encoding; the static handler answers a 304, a
// 206 and a small or incompressible file before or without compression. Weak and varied
// everywhere, a revalidation's 304 never disagrees with its 200, whatever the encoding; an
// If-Range never matches a weak tag, so it gets the whole file (the assets are hashed and
// immutable, and need no resumed range).
import { Cookies, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { Effect } from "effect";

export const IMMUTABLE = "public, max-age=31536000, immutable";
export const SHORT = "public, max-age=60";
export const NO_CACHE = "no-cache";
export const NO_STORE = "no-store";

/** Whether a path is one of the GraphQL routes, or a route that must never be cached. */
const neverCached = (path: string): boolean =>
  path === "/graphql" ||
  path.startsWith("/graphql/") ||
  path === "/healthz" ||
  path === "/__probe" ||
  path.startsWith("/__search-gate");

/** Whether a response depends on who asks: it sets a cookie, or varies on one. */
const personal = (headers: Readonly<Record<string, string | undefined>>): boolean => {
  const vary = (headers["vary"] ?? "").toLowerCase();
  return (
    headers["set-cookie"] !== undefined ||
    vary.includes("cookie") ||
    vary.includes("authorization") ||
    vary.includes("*")
  );
};

/**
 * The Cache-Control header for a response, by its request's method and path. `setsCookie` says
 * the response sets a cookie it keeps apart from `headers` (an Effect response's `cookies`).
 */
export const cacheControlFor = (
  method: string,
  path: string,
  status: number,
  headers: Readonly<Record<string, string | undefined>>,
  setsCookie = false,
): string => {
  if (neverCached(path) || setsCookie || personal(headers)) {
    return NO_STORE;
  }
  const read = method === "GET" || method === "HEAD";
  const cached = read && (status === 200 || status === 304);
  if (path.startsWith("/assets/")) {
    return cached ? IMMUTABLE : NO_STORE;
  }
  const own = headers["cache-control"];
  if (own !== undefined) {
    return own;
  }
  if (!cached) {
    return NO_STORE;
  }
  // Only HttpStaticServer sets an ETag: other static files keep the 60 s public cache, while SSR
  // pages and React Router's `.data` responses revalidate on every use.
  return headers["etag"] !== undefined ? SHORT : NO_CACHE;
};

/** The path of a request URL (no query string). */
const pathOf = (url: string): string => {
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
};

/** A static file's answer, weak and varied on Accept-Encoding; any other response unchanged. */
export const withWeakEtag = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  const etag = response.headers["etag"];
  if (etag === undefined) {
    return response;
  }
  return HttpServerResponse.setHeader(
    varyOnEncoding(response),
    "etag",
    etag.startsWith("W/") ? etag : `W/${etag}`,
  );
};

/** The response with Accept-Encoding in its Vary header (added once, beside any other name). */
export const varyOnEncoding = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  const vary = response.headers["vary"];
  if (vary?.split(",").some((name) => name.trim().toLowerCase() === "accept-encoding") === true) {
    return response;
  }
  return HttpServerResponse.setHeader(
    response,
    "vary",
    vary === undefined ? "Accept-Encoding" : `${vary}, Accept-Encoding`,
  );
};

/**
 * Sets Cache-Control on every response the router sends, and weakens static files' ETags (a
 * global HttpRouter middleware).
 */
export const cachingMiddleware = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const response = withWeakEtag(yield* httpEffect);
      return HttpServerResponse.setHeader(
        response,
        "cache-control",
        cacheControlFor(
          request.method,
          pathOf(request.url),
          response.status,
          response.headers,
          !Cookies.isEmpty(response.cookies),
        ),
      );
    }),
  { global: true },
);
