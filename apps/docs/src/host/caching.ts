// The site's Cache-Control headers (docs/plan.html D8, "Caching"). Railway's edge is not a CDN:
// these headers are what browsers (and a CDN, if one is ever put in front) cache by.
//
// - /graphql, /graphql/playground (and their SSE streams), the healthcheck and the test routes:
//   no-store, always, whatever the route set (the core sends `no-cache` on a stream).
// - A response that varies by request or user (it sets a cookie, or says it varies on one):
//   no-store, before any other rule (an asset's, or a header the route set). An Effect response
//   keeps its cookies apart from its headers (HttpServerResponse.fromWeb moves a Web Response's
//   Set-Cookie into `cookies`), so both are checked.
// - Hashed build assets (/assets/*, answered 200): a year, immutable. A missing one (an old tab
//   asking for a chunk a deploy removed) is never cached.
// - Anything else that set its own header keeps it (React Router's /__manifest, keyed by the build
//   version).
// - A page or other static file answered 200 to a GET or HEAD: a short public cache; any other
//   status or method gets none.
import { Cookies, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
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
  if (path.startsWith("/assets/")) {
    return read && status === 200 ? IMMUTABLE : NO_STORE;
  }
  const own = headers["cache-control"];
  if (own !== undefined) {
    return own;
  }
  return read && status === 200 ? SHORT : NO_STORE;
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
