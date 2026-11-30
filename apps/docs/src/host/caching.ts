// The site's Cache-Control headers (docs/plan.html D8, "Caching"). Railway's edge is not a CDN:
// these headers are what browsers (and a CDN, if one is ever put in front) cache by.
//
// - /graphql, /graphql/playground (and their SSE streams), the healthcheck and the test routes:
//   no-store, always, whatever the route set (the core sends `no-cache` on a stream).
// - Hashed build assets (/assets/*, answered 200): a year, immutable. A missing one (an old tab
//   asking for a chunk a deploy removed) is never cached.
// - Anything else that set its own header keeps it (React Router's /__manifest, keyed by the build
//   version).
// - A page or other static file answered 200 to a GET or HEAD: a short public cache. A response
//   that varies by request or user (it sets a cookie, or says it varies on one) gets none, and
//   neither does any other status or method.
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { Effect } from "effect";

export const IMMUTABLE = "public, max-age=31536000, immutable";
export const SHORT = "public, max-age=60";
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

/** The Cache-Control header for a response, by its request's method and path. */
export const cacheControlFor = (
  method: string,
  path: string,
  status: number,
  headers: Readonly<Record<string, string | undefined>>,
): string => {
  if (neverCached(path)) {
    return NO_STORE;
  }
  const read = method === "GET" || method === "HEAD";
  if (path.startsWith("/assets/")) {
    return read && status === 200 ? IMMUTABLE : NO_STORE;
  }
  const own = headers["cache-control"];
  if (own !== undefined) {
    return own;
  }
  return read && status === 200 && !personal(headers) ? SHORT : NO_STORE;
};

/** The path of a request URL (no query string). */
const pathOf = (url: string): string => {
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
};

/** Sets Cache-Control on every response the router sends (a global HttpRouter middleware). */
export const cachingMiddleware = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const response = yield* httpEffect;
      return HttpServerResponse.setHeader(
        response,
        "cache-control",
        cacheControlFor(request.method, pathOf(request.url), response.status, response.headers),
      );
    }),
  { global: true },
);
