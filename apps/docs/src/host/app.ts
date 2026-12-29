// The host's routes, shared by production and development (src/host.ts): /graphql is the GraphQL
// route (effectRouteLayer, with its drain finalizer), which runs only the documents relay-compiler
// persisted (trustedDocuments(): a request sends a documentId); /graphql/playground is the
// playground's server, a second one over the same schema that takes any query as text, within
// its limits (src/playground/server.ts); every other path is React Router's handler,
// after the static files of build/client in production; /__probe serves the resolvers' recorded
// ends, and /__search-gate holds and releases the search's second stage, when the probe is on
// (the browser tests); /healthz answers Railway's deploy check once the server build loads, with
// the deployment (`{ "commit": "<sha>", "deploy": "<run id>-<run attempt>" }`, "unknown" for both
// outside a deploy: src/host/deployment.ts).
// Static files and documents are compressed when the request accepts it; the build's scripts and
// stylesheets are sent precompressed (src/host/precompressed.ts). Every response gets its
// Cache-Control header (src/host/caching.ts) and the security headers (src/host/security.ts). The caller provides the
// services outside the
// router (HttpRouter.serve, or the fiber that makes the dev handler), so the route fibers, and
// the in-process queries that run in a document's context, carry them.
import { Effect, Layer } from "effect";
import {
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http";
import type { HttpServerError } from "effect/http";
import { effectRouteLayer } from "gratos-server/effect";
import type { GqlResultError, GratosSchema, Server } from "gratos-server";

import { makeServer } from "../graphql.ts";
import type { Services } from "../graphql.ts";
import { PLAYGROUND_PATH } from "../playground/limits.ts";
import { makePlaygroundServer, playgroundRoute } from "../playground/server.ts";
import { Content } from "../services/Content.ts";
import { Probe } from "../services/Probe.ts";
import { SearchGate, SearchIndex } from "../services/SearchIndex.ts";
import { cachingMiddleware, pathOf, varyOnEncoding } from "./caching.ts";
import { UNKNOWN_DEPLOYMENT } from "./deployment.ts";
import type { Deployment } from "./deployment.ts";
import { documentRoute } from "./documents.ts";
import { persistedDocuments } from "./persisted.ts";
import { MAX_ACCEPT_ENCODING, precompressedAssets } from "./precompressed.ts";
import type { LoadBuild } from "./documents.ts";
import { securityMiddleware } from "./security.ts";

export interface HostOptions {
  readonly mode: "production" | "development";
  /** The server build: the built one in production, Vite's in development. */
  readonly load: LoadBuild;
  /** The directory of static files served before React Router (production: build/client). */
  readonly staticRoot?: string | undefined;
  /**
   * Serves GET /__probe (the resolvers' recorded ends) and /__search-gate (SearchGate). Default
   * false.
   */
  readonly probe?: boolean | undefined;
  /** Receives every GraphQL error, unmasked. Default: the Effect logger. */
  readonly report?: ((error: GqlResultError) => void) | undefined;
  /**
   * The documents /graphql runs, id to text. Default: relay-compiler's persisted map
   * (src/host/persisted.ts).
   */
  readonly documents?: Readonly<Record<string, string>> | undefined;
  /** The playground's response cap, in bytes. Default PLAYGROUND_LIMITS.maxResponseBytes. */
  readonly playgroundMaxResponseBytes?: number | undefined;
  /** The playground's deadline, in ms. Default PLAYGROUND_LIMITS.deadlineMs (a test shortens it). */
  readonly playgroundDeadlineMs?: number | undefined;
  /**
   * Receives each GraphQL server the routes make, once they are made: the host ends their
   * subscriptions (`control.closeStreams()`) when it shuts down.
   */
  readonly onServer?: ((server: Server) => void) | undefined;
  /** The deployment /healthz reports (src/host/deployment.ts). Default UNKNOWN_DEPLOYMENT. */
  readonly deployment?: Deployment | undefined;
}

/**
 * The services the resolvers run on: a recording Probe, and a search index whose second stage a
 * test can hold (SearchIndex.gated, its gate served at /__search-gate), only when `probe` is on
 * (DOCS_PROBE=1); else a Probe that keeps nothing, and the plain index. The index is built once,
 * here, from the content index. A test builds its own (its own content index, or its own Probe).
 */
export const defaultServices = (options: { readonly probe: boolean }): Layer.Layer<Services> =>
  servicesWith({ probe: options.probe, content: Content.layer });

/** The services over `content`, as defaultServices builds them. */
export const servicesWith = (options: {
  readonly probe: boolean;
  readonly content: Layer.Layer<Content>;
}): Layer.Layer<Services> =>
  Layer.mergeAll(
    options.probe ? SearchIndex.gated : SearchIndex.layer,
    options.probe ? Probe.layer : Probe.noop,
  ).pipe(Layer.provideMerge(Layer.mergeAll(options.content, SearchGate.layer)));

/**
 * What compresses a response as it is sent, first choice first, at Effect's default levels. Brotli
 * costs a page about as much CPU as rendering it; zstd and gzip a fifth to two fifths of that, for a few
 * percent more bytes (docs/plan.html, "Lighter compression for pages"). The build's `.br` files
 * are not chosen here: a script or stylesheet stays Brotli for any request that takes it.
 */
const ON_THE_FLY = ["zstd", "gzip", "br", "deflate"] as const;

/**
 * The longest path looked up as a static file. No built file's name comes near it, and a file system
 * fails on a longer one (ENAMETOOLONG), which would answer 500: React Router answers its 404.
 */
const MAX_STATIC_PATH = 255;

/** The routes, as a Layer for HttpRouter.serve (production) or HttpRouter.toHttpEffect (dev). */
export const routesLayer = (schema: GratosSchema, options: HostOptions) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const services = yield* Effect.context<Services>();
      const server = makeServer(schema, services, {
        documents: options.documents ?? persistedDocuments(),
        report: options.report,
      });
      const playground = makePlaygroundServer(schema, services, {
        report: options.report,
        maxResponseBytes: options.playgroundMaxResponseBytes,
      });
      options.onServer?.(server);
      options.onServer?.(playground);
      const documents = documentRoute(server, options.load, options.mode);
      const files =
        options.staticRoot === undefined
          ? undefined
          : yield* HttpStaticServer.make({ root: options.staticRoot, index: undefined });
      const precompressed =
        options.staticRoot === undefined
          ? undefined
          : yield* precompressedAssets(options.staticRoot);
      const probe = yield* Probe;
      const gate = yield* SearchGate;
      const { commit, deploy } = options.deployment ?? UNKNOWN_DEPLOYMENT;
      const healthz = HttpServerResponse.jsonUnsafe({ commit, deploy });
      /**
       * A static file when there is one (a script or stylesheet precompressed when the request
       * takes it: src/host/precompressed.ts), else React Router.
       */
      const pages = (
        request: HttpServerRequest.HttpServerRequest,
      ): Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        HttpServerError.HttpServerError | HttpServerError.RequestError,
        HttpServerRequest.HttpServerRequest
      > =>
        files !== undefined &&
        (request.method === "GET" || request.method === "HEAD") &&
        pathOf(request.url).length <= MAX_STATIC_PATH
          ? (precompressed === undefined
              ? files
              : Effect.flatMap(files, (response) => precompressed(request, response))
            ).pipe(Effect.catchReason("HttpServerError", "RouteNotFound", () => documents(request)))
          : documents(request);
      const compressedPages = HttpMiddleware.compression({ algorithms: ON_THE_FLY })(
        Effect.flatMap(HttpServerRequest.HttpServerRequest, pages),
      );
      return Layer.mergeAll(
        effectRouteLayer(server),
        // Every response's Cache-Control (a global middleware, whatever its place here).
        cachingMiddleware,
        // And its security headers.
        securityMiddleware,
        // Railway's deploy check: the new instance takes traffic once its server build loads.
        // Its commit and deploy id tell the deploy workflow which upload answers
        // (docs-production.yml waits for its own).
        HttpRouter.add(
          "GET",
          "/healthz",
          Effect.promise(() => options.load()).pipe(Effect.as(healthz)),
        ),
        HttpRouter.add(
          "*",
          PLAYGROUND_PATH,
          playgroundRoute(playground, { deadlineMs: options.playgroundDeadlineMs }),
        ),
        // Static files and documents, compressed when the request accepts it (docs/plan.html "A
        // compile playground", P2), by ON_THE_FLY's order among what the request takes (any
        // q-value over 0, whatever its weight), with Effect's other defaults (text, JSON,
        // JavaScript and SVG of 1 KB or more). The GraphQL routes and
        // their streams are not wrapped. A longer Accept-Encoding than any browser sends is
        // answered uncompressed, without reaching Effect's parser, whose whitespace handling
        // takes time quadratic in the header's length (about 380 ms for 16 KB of spaces); it
        // still varies on Accept-Encoding, so a cache never gives it to another request.
        HttpRouter.add("*", "/*", (request) =>
          (request.headers["accept-encoding"]?.length ?? 0) > MAX_ACCEPT_ENCODING
            ? Effect.map(pages(request), varyOnEncoding)
            : compressedPages,
        ),
        options.probe === true
          ? HttpRouter.add(
              "GET",
              "/__probe",
              Effect.sync(() => HttpServerResponse.jsonUnsafe(probe.ends())),
            )
          : Layer.empty,
        // The tests' search gate (SearchIndex.gated): POST hold, POST release, GET how many
        // searches it holds.
        options.probe === true
          ? Layer.mergeAll(
              // With ?releaseAfterMs=n, the gate opens by itself n ms later: the shutdown test
              // holds requests across a SIGTERM, after which it can send nothing more.
              HttpRouter.add(
                "POST",
                "/__search-gate/hold",
                Effect.gen(function* () {
                  const request = yield* HttpServerRequest.HttpServerRequest;
                  const after = Number(
                    new URL(request.url, "http://host").searchParams.get("releaseAfterMs") ?? "",
                  );
                  gate.hold();
                  if (Number.isInteger(after) && after > 0) {
                    setTimeout(() => {
                      gate.release();
                    }, after);
                  }
                  return HttpServerResponse.empty({ status: 204 });
                }),
              ),
              HttpRouter.add(
                "POST",
                "/__search-gate/release",
                Effect.sync(() => {
                  gate.release();
                  return HttpServerResponse.empty({ status: 204 });
                }),
              ),
              HttpRouter.add(
                "GET",
                "/__search-gate",
                Effect.sync(() => HttpServerResponse.jsonUnsafe({ held: gate.held() })),
              ),
            )
          : Layer.empty,
      );
    }),
  );
