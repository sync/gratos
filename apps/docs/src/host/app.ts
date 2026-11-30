// The host's routes, shared by production and development (src/host.ts): /graphql is the GraphQL
// route (effectRouteLayer, with its drain finalizer), which runs only the documents relay-compiler
// persisted (trustedDocuments(): a request sends a documentId); every other path is React Router's handler,
// after the static files of build/client in production; /__probe serves the resolvers' recorded
// ends when the probe is on (the browser tests). The caller provides the services outside the
// router (HttpRouter.serve, or the fiber that makes the dev handler), so the route fibers, and
// the in-process queries that run in a document's context, carry them.
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse, HttpStaticServer } from "effect/http";
import type { HttpServerError, HttpServerRequest } from "effect/http";
import { effectRouteLayer } from "gratos-server/effect";
import type { GraphQLError, GraphQLSchema } from "graphql";

import { makeServer } from "../graphql.ts";
import type { Services } from "../graphql.ts";
import { Content } from "../services/Content.ts";
import { Pages } from "../services/Pages.ts";
import { Probe } from "../services/Probe.ts";
import { documentRoute } from "./documents.ts";
import { persistedDocuments } from "./persisted.ts";
import type { LoadBuild } from "./documents.ts";

export interface HostOptions {
  readonly mode: "production" | "development";
  /** The server build: the built one in production, Vite's in development. */
  readonly load: LoadBuild;
  /** The directory of static files served before React Router (production: build/client). */
  readonly staticRoot?: string | undefined;
  /** Serves GET /__probe (the resolvers' recorded ends). Default false. */
  readonly probe?: boolean | undefined;
  /** Receives every GraphQL error, unmasked. Default: the Effect logger. */
  readonly report?: ((error: GraphQLError) => void) | undefined;
  /**
   * The documents /graphql runs, id to text. Default: relay-compiler's persisted map
   * (src/host/persisted.ts).
   */
  readonly documents?: Readonly<Record<string, string>> | undefined;
}

/**
 * The services the resolvers run on: a recording Probe only when `probe` is on (DOCS_PROBE=1),
 * else one that keeps nothing. A test builds its own (shorter delays, its own Probe).
 */
export const defaultServices = (options: { readonly probe: boolean }): Layer.Layer<Services> =>
  Layer.mergeAll(Content.layer, Pages.layer, options.probe ? Probe.layer : Probe.noop);

/** The routes, as a Layer for HttpRouter.serve (production) or HttpRouter.toHttpEffect (dev). */
export const routesLayer = (schema: GraphQLSchema, options: HostOptions) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const services = yield* Effect.context<Services>();
      const server = makeServer(schema, services, {
        documents: options.documents ?? persistedDocuments(),
        report: options.report,
      });
      const documents = documentRoute(server, options.load, options.mode);
      const files =
        options.staticRoot === undefined
          ? undefined
          : yield* HttpStaticServer.make({ root: options.staticRoot, index: undefined });
      const probe = yield* Probe;
      /** A static file when there is one, else React Router. */
      const pages = (
        request: HttpServerRequest.HttpServerRequest,
      ): Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        HttpServerError.HttpServerError | HttpServerError.RequestError,
        HttpServerRequest.HttpServerRequest
      > =>
        files !== undefined && (request.method === "GET" || request.method === "HEAD")
          ? files.pipe(
              Effect.catchTag(
                "HttpServerError",
                (
                  error,
                ): Effect.Effect<
                  HttpServerResponse.HttpServerResponse,
                  HttpServerError.HttpServerError | HttpServerError.RequestError
                > =>
                  error.reason._tag === "RouteNotFound" ? documents(request) : Effect.fail(error),
              ),
            )
          : documents(request);
      return Layer.mergeAll(
        effectRouteLayer(server),
        HttpRouter.add("*", "/*", pages),
        options.probe === true
          ? HttpRouter.add(
              "GET",
              "/__probe",
              Effect.sync(() => HttpServerResponse.jsonUnsafe(probe.ends())),
            )
          : Layer.empty,
      );
    }),
  );
