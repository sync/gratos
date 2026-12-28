// The docs site's one process (docs/plan.html, "What we build": host): `pnpm start` (production)
// or `pnpm dev` (one port for Vite, React Router and /graphql).
//
// Production: NodeHttpServer owns the listener, and HttpRouter serves the routes of
// src/host/app.ts: /graphql, then build/client's static files, then the built React Router
// server (build/server/index.js), loaded once.
// Development (DOCS_DEV=1): a Node http server runs Vite's middleware first (its client modules,
// HMR on the same server) and hands every other request to NodeHttpServer's handler
// (NodeHttpServer.makeHandler) for the same routes, with the React Router build loaded through
// Vite on each request. Vite is imported only then, so a production start never loads it.
//
// The app listens on PORT (default 3000) and HOST (default 127.0.0.1; 0.0.0.0 in the container).
// DOCS_BUILD_DIR and DOCS_PERSISTED_DOCUMENTS serve another build and its documents (the deploy
// test's next build, scripts/next-build.ts); by default, apps/docs/build and the generated map.
// /healthz reports the commit and the deploy id in apps/docs/deploy.json, which only a deploy
// writes (src/host/deployment.ts).
//
// Traces go over OTLP when OTEL_EXPORTER_OTLP_ENDPOINT is set (src/tracing.ts), else nowhere.
//
// Shutdown (production, on SIGTERM: a Railway deploy, docs/plan.html D8). NodeRuntime.runMain
// interrupts the layer, whose finalizers run in reverse order:
// 1. the stream closer, built after HttpRouter.serve and so released first, calls
//    control.closeStreams() on every GraphQL server: open subscription streams end at once,
//    without `event: complete` (their clients subscribe again, to the new instance), and a
//    subscription still being set up, or a new one, gets a 503 SERVER_SHUTTING_DOWN;
// 2. NodeHttpServer's close stops accepting connections and waits, up to
//    GRACEFUL_SHUTDOWN_TIMEOUT (below Railway's drainingSeconds, .railway/railway.ts), for the
//    page renders, queries and multipart responses in flight to finish. Node's close ends only
//    the connections idle at that moment, so each kept-alive connection is closed as soon as
//    its response finishes (closeWhenIdle), rather than when its client drops it;
// 3. the routes' drain (no mutation on this site), then the services and the tracer's last
//    export.
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";

import { NodeHttpPlatform, NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import type { Server } from "gratos-server";
import type { ServerBuild } from "react-router";

import { getSchema } from "./generated/schema.ts";
import { routesLayer } from "./host/app.ts";
import { DEPLOYMENT_FILE, readDeployment } from "./host/deployment.ts";
import { buildDirectory } from "./host/buildDirectory.ts";
import { asServerBuild } from "./host/documents.ts";
import { persistedDocuments } from "./host/persisted.ts";
import { defaultServices } from "./host/services.ts";
import { tracingLayer } from "./tracing.ts";

const appRoot = new URL("../", import.meta.url);
const dev = process.env["DOCS_DEV"] === "1";
const probe = process.env["DOCS_PROBE"] === "1";

/**
 * How long shutdown waits for responses in flight: below Railway's drainingSeconds (30 s), so the
 * process exits on its own before Railway kills it.
 */
const GRACEFUL_SHUTDOWN_TIMEOUT = "15 seconds";

/**
 * A Node HTTP server whose kept-alive connections close once their response finishes, after
 * `closing()` turns true: Node's own close ends only the connections idle when it is called, and a
 * client keeps an idle one open for seconds, which the close would wait out.
 */
const closeWhenIdle = (closing: () => boolean): HttpServer => {
  const server = createHttpServer();
  server.on("request", (_request: IncomingMessage, response: ServerResponse) => {
    response.once("finish", () => {
      if (closing()) {
        setImmediate(() => {
          server.closeIdleConnections();
        });
      }
    });
  });
  return server;
};

/** The OTLP tracer when OTEL_EXPORTER_OTLP_ENDPOINT is set, posting with fetch; otherwise none. */
const tracing = tracingLayer().pipe(Layer.provide(FetchHttpClient.layer));

const listenConfig = Effect.gen(function* () {
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000));
  const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"));
  return { port, host };
});

/** A built server: the one module build/server/index.js, imported once. */
const production = Layer.unwrap(
  Effect.gen(function* () {
    const { port, host } = yield* listenConfig;
    const buildDir = buildDirectory(process.env["DOCS_BUILD_DIR"], appRoot);
    const documentsFile = process.env["DOCS_PERSISTED_DOCUMENTS"];
    const buildUrl = new URL("server/index.js", buildDir).href;
    let build: Promise<ServerBuild> | undefined;
    const servers: Array<Server> = [];
    let closing = false;
    const routes = routesLayer(getSchema(), {
      mode: "production",
      load: () => (build ??= import(buildUrl).then(asServerBuild)),
      staticRoot: fileURLToPath(new URL("client", buildDir)),
      documents: documentsFile === undefined ? undefined : persistedDocuments(documentsFile),
      probe,
      deployment: readDeployment(new URL(DEPLOYMENT_FILE, appRoot)),
      onServer: (server) => {
        servers.push(server);
      },
    });
    const served = HttpRouter.serve(routes).pipe(
      Layer.provide(defaultServices({ probe })),
      Layer.provide(tracing),
      Layer.provide(
        NodeHttpServer.layer(() => closeWhenIdle(() => closing), {
          port,
          host,
          gracefulShutdownTimeout: GRACEFUL_SHUTDOWN_TIMEOUT,
        }),
      ),
    );
    // Built after the served app, so its finalizer runs before NodeHttpServer's close waits.
    const closeStreams = Layer.effectDiscard(
      Effect.addFinalizer(() =>
        Effect.sync(() => {
          closing = true;
          for (const server of servers) {
            server.control.closeStreams();
          }
        }).pipe(Effect.andThen(Effect.logInfo("Shutting down: subscriptions closed"))),
      ),
    );
    return closeStreams.pipe(Layer.provide(served));
  }),
);

/** Vite's middleware first, then NodeHttpServer's handler for the routes, on one port. */
const development = Effect.gen(function* () {
  const { port, host } = yield* listenConfig;
  const httpServer = createHttpServer();
  const vite = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const { createServer } = await import("vite");
      return createServer({
        root: fileURLToPath(appRoot),
        appType: "custom",
        server: { middlewareMode: true, hmr: { server: httpServer } },
      });
    }),
    (server) => Effect.promise(() => server.close()),
  );
  const routes = routesLayer(getSchema(), {
    mode: "development",
    load: () => vite.ssrLoadModule("virtual:react-router/server-build").then(asServerBuild),
    probe,
  });
  const app = yield* HttpRouter.toHttpEffect(routes);
  const scope = yield* Effect.scope;
  const handler = yield* NodeHttpServer.makeHandler(app, { scope });
  httpServer.on("request", (request: IncomingMessage, response: ServerResponse) => {
    vite.middlewares(request, response, () => {
      handler(request, response);
    });
  });
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      httpServer.listen(port, host, () => {
        resume(Effect.void);
      });
    }),
    () =>
      Effect.callback<void>((resume) => {
        httpServer.close(() => {
          resume(Effect.void);
        });
        httpServer.closeAllConnections();
      }),
  );
  yield* Effect.logInfo(`Listening on http://${host}:${port} (dev)`);
  return yield* Effect.never;
});

(dev
  ? Effect.scoped(development).pipe(
      Effect.provide(
        defaultServices({ probe }).pipe(
          Layer.provideMerge(tracing),
          Layer.provideMerge(NodeHttpPlatform.layer),
        ),
      ),
    )
  : Layer.launch(production)
).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
