// The security headers every response gets: a browser takes a file for the type it is sent with, no
// other site shows this one in a frame, and a link to another site sends it the origin only. The
// site has no Strict-Transport-Security: browsers already open every .dev domain over HTTPS only.
import { Effect } from "effect";
import { HttpEffect, HttpRouter, HttpServerResponse } from "effect/http";

export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "frame-ancestors 'none'",
  "referrer-policy": "strict-origin-when-cross-origin",
} as const;

/**
 * Sets SECURITY_HEADERS on every response the router sends, the ones Effect makes for a route that
 * failed included (a global HttpRouter middleware).
 */
export const securityMiddleware = HttpRouter.middleware(
  HttpEffect.withPreResponseHandler((_request, response) =>
    Effect.succeed(HttpServerResponse.setHeaders(response, SECURITY_HEADERS)),
  ),
  { global: true },
);
