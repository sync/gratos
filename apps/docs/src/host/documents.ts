// Every path but /graphql: React Router's request handler, with the GraphQL route run in process
// for its loaders (docs/plan.html, "The SSR contract", "In process means through the route").
//
// Each runs in its own span, `ssr.render`, below the HTTP span. A document request is converted
// to a Web Request whose signal aborts when the client leaves
// (NodeHttpServer interrupts the route fiber; Effect.promise's signal follows it). Its load context
// carries an InProcessGraphQL bound to this request's Effect context: the route fiber's context,
// without its Scope, so the render's span is the parent of the query's spans and the app's services
// and tracer are the route's. execute(request, read) builds an HttpServerRequest from the
// loader's Web Request (fromWeb) and runs effectRoute(server) on it, Effect.scoped, with the
// scope open until `read` has read the response (HttpServerResponse.toWeb) to its end. The run
// is tied to request.signal, which the loader sets to the document request's own signal.
import { Context, Effect, Predicate, Scope } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import type { HttpServerError } from "effect/http";
import type { Server } from "gratos-server";
import { effectRoute } from "gratos-server/effect";
import { createRequestHandler, RouterContextProvider } from "react-router";
import type { RequestHandler, RouterContext, ServerBuild } from "react-router";

import type { InProcessGraphQL } from "../../app/context.ts";

/** The server build the host serves: loaded once in production, per request in dev (Vite). */
export type LoadBuild = () => Promise<ServerBuild>;

/** A module that looks like a React Router server build (its entry and its routes). */
export const isServerBuild = (module: unknown): module is ServerBuild =>
  Predicate.hasProperty(module, "entry") &&
  Predicate.hasProperty(module, "routes") &&
  Predicate.hasProperty(module, "assets");

/** The key app/context.ts made with React Router's createContext (an object, typed there). */
const isGraphQLContext = (value: unknown): value is RouterContext<InProcessGraphQL> =>
  Predicate.isObject(value);

/** The load-context key the build's entry.server exports (app/context.ts). */
const contextKeyOf = (build: ServerBuild): RouterContext<InProcessGraphQL> => {
  const entry = build.entry.module;
  const key = "graphqlContext" in entry ? entry.graphqlContext : undefined;
  if (!isGraphQLContext(key)) {
    throw new Error("The server build's entry.server does not export graphqlContext.");
  }
  return key;
};

/** `module` as a server build, or an error that says what it is not. */
export const asServerBuild = (module: unknown): ServerBuild => {
  if (!isServerBuild(module)) {
    throw new Error("The module is not a React Router server build.");
  }
  return module;
};

/** The GraphQL route, run in process inside `context` (a document request's). */
export const inProcess = (server: Server, context: Context.Context<never>): InProcessGraphQL => {
  const route = effectRoute(server);
  return {
    execute: (request, read) =>
      Effect.runPromiseWith(context)(
        Effect.scoped(
          route(HttpServerRequest.fromWeb(request)).pipe(
            Effect.flatMap((response) =>
              Effect.promise(() => read(HttpServerResponse.toWeb(response, { context }))),
            ),
          ),
        ),
        { signal: request.signal },
      ),
  };
};

/** The route handler for documents (and React Router's .data requests). */
export const documentRoute = (
  server: Server,
  load: LoadBuild,
  mode: "production" | "development",
) => {
  const handlers = new WeakMap<ServerBuild, RequestHandler>();
  return (
    req: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<HttpServerResponse.HttpServerResponse, HttpServerError.RequestError> =>
    // The render's own span, below the HTTP one: the loaders' in-process queries hang below it.
    Effect.withSpan("ssr.render", { attributes: { "http.request.method": req.method } })(
      Effect.withFiber((fiber) => {
        const context = Context.omit(Scope.Scope)(fiber.context);
        const controller = new AbortController();
        return HttpServerRequest.toWeb(req, { signal: controller.signal }).pipe(
          Effect.flatMap((request) =>
            Effect.promise(async (signal) => {
              signal.addEventListener(
                "abort",
                () => {
                  controller.abort(signal.reason);
                },
                { once: true },
              );
              const build = await load();
              let handler = handlers.get(build);
              if (handler === undefined) {
                handler = createRequestHandler(build, mode);
                handlers.set(build, handler);
              }
              const loadContext = new RouterContextProvider();
              loadContext.set(contextKeyOf(build), inProcess(server, context));
              return handler(request, loadContext);
            }),
          ),
          Effect.map((response) => HttpServerResponse.fromWeb(response)),
        );
      }),
    );
};
