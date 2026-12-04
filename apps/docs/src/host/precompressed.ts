// The build's scripts and stylesheets, sent precompressed (docs/plan.html "A compile playground",
// P4, for the compile playground's compiler; "Faster everywhere", S7, for the rest). The build
// writes `<asset>.br` beside each one, at brotli's best quality (scripts/precompress.ts): the
// compiler is about 0.89 MB, where the pages handler's on-the-fly brotli (Effect's default
// quality, 4) sends 1.13 MB and spends about 40 ms of CPU on each request, and the other chunks
// are about a seventh smaller than on the fly.
//
// The static handler answers first, as for any file. Only its 200 for an asset with a `.br`, to a
// GET or HEAD with no Range whose Accept-Encoding Effect's compression would answer with br,
// becomes the `.br` file's bytes: `Content-Encoding: br`, the `.br`'s length, and the asset's own
// Content-Type and weak ETag (caching.ts weakens it, as for every static file), so a revalidation
// gets the same 304 whatever the encoding. Effect's middleware passes a response that already has
// a Content-Encoding unchanged. Every other answer (a 206, a 304, gzip, no `.br`) is the static
// handler's, compressed on the fly as before.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { Effect } from "effect";
import { HttpPlatform, HttpServerResponse } from "effect/http";
import type { HttpServerRequest } from "effect/http";

/**
 * The longest Accept-Encoding the pages handler compresses for, or answers with the `.br`.
 * Browsers send about 30 characters (`gzip, deflate, br, zstd`).
 */
export const MAX_ACCEPT_ENCODING = 256;

/**
 * An asset's path, its file name captured: a name Vite writes (`[name]-[hash].js`), of letters,
 * digits, `_`, `-` and `.`, so the path the static handler decodes is the same text.
 */
const ASSET = /^\/assets\/([\w.-]+)$/;

/** One Accept-Encoding member, as Effect's compression parses it. */
const ACCEPT_MEMBER = /^([a-z0-9!#$%&'*+.^_`|~-]+)(?:;q=(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/;

/**
 * Whether Effect's compression (HttpMiddleware.compression, effect 4.2.0) would answer this
 * Accept-Encoding with br, its first choice: `br`, else `*`, with a positive q-value, in a header
 * whose every member parses (a malformed one gets no encoding at all). Effect does not export its
 * negotiation, so this is the same rule, over headers no longer than MAX_ACCEPT_ENCODING.
 */
export const acceptsBrotli = (header: string | undefined): boolean => {
  if (header === undefined || header.length > MAX_ACCEPT_ENCODING) {
    return false;
  }
  const accepted = new Map<string, number>();
  for (const part of header.split(",")) {
    const member = part
      .trim()
      .toLowerCase()
      .replaceAll(/[ \t]*;[ \t]*/g, ";");
    if (member === "") {
      continue;
    }
    const match = ACCEPT_MEMBER.exec(member);
    if (match === null) {
      return false;
    }
    accepted.set(match[1] ?? "", match[2] === undefined ? 1 : Number(match[2]));
  }
  const quality = accepted.get("br") ?? accepted.get("*");
  return quality !== undefined && quality > 0;
};

/**
 * The function that turns the static handler's answer for an asset with a `.br` (to a GET or
 * HEAD: the only requests the pages handler gives it) into the `.br` file's, when the request
 * takes it; any other answer unchanged. The `.br` files are the ones in `<staticRoot>/assets`
 * when the host starts (a build never changes under a running host).
 */
export const precompressedAssets = (staticRoot: string) =>
  Effect.gen(function* () {
    const platform = yield* HttpPlatform.HttpPlatform;
    const assets = join(staticRoot, "assets");
    const brotli = new Set(
      // A script's or stylesheet's: a `.br` is never sent for another `.br`.
      existsSync(assets)
        ? readdirSync(assets).filter((name) => /\.(?:js|css)\.br$/.test(name))
        : [],
    );
    return (
      request: HttpServerRequest.HttpServerRequest,
      response: HttpServerResponse.HttpServerResponse,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
      const name = ASSET.exec(pathOf(request.url))?.[1];
      if (
        name === undefined ||
        response.status !== 200 ||
        request.headers["range"] !== undefined ||
        !brotli.has(`${name}.br`) ||
        !acceptsBrotli(request.headers["accept-encoding"])
      ) {
        return Effect.succeed(response);
      }
      return platform.fileResponse(join(assets, `${name}.br`)).pipe(
        Effect.map((file) => {
          // The asset's headers (its type, weak ETag, Vary, Last-Modified), with the `.br`'s length.
          const length = file.headers["content-length"];
          const encoded = HttpServerResponse.setHeaders(file, {
            ...response.headers,
            "content-encoding": "br",
          });
          return length === undefined
            ? HttpServerResponse.removeHeader(encoded, "content-length")
            : HttpServerResponse.setHeader(encoded, "content-length", length);
        }),
        // A `.br` that cannot be read (removed under a running host) leaves the plain answer.
        Effect.catch(() => Effect.succeed(response)),
      );
    };
  });

/** The path of a request URL (no query string). */
const pathOf = (url: string): string => {
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
};
