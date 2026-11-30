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
import { createServer as createHttpServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { NodeHttpPlatform, NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import type { ServerBuild } from "react-router";

import { getSchema } from "./generated/schema.ts";
import { defaultServices, routesLayer } from "./host/app.ts";
import { asServerBuild } from "./host/documents.ts";

const appRoot = new URL("../", import.meta.url);
const dev = process.env["DOCS_DEV"] === "1";
const probe = process.env["DOCS_PROBE"] === "1";

const listenConfig = Effect.gen(function* () {
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000));
  const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"));
  return { port, host };
});

/** A built server: the one module build/server/index.js, imported once. */
const production = Layer.unwrap(
  Effect.gen(function* () {
    const { port, host } = yield* listenConfig;
    const buildUrl = new URL("build/server/index.js", appRoot).href;
    let build: Promise<ServerBuild> | undefined;
    const routes = routesLayer(getSchema(), {
      mode: "production",
      load: () => (build ??= import(buildUrl).then(asServerBuild)),
      staticRoot: new URL("build/client", appRoot).pathname,
      probe,
    });
    return HttpRouter.serve(routes).pipe(
      Layer.provide(defaultServices({ probe })),
      Layer.provide(NodeHttpServer.layer(() => createHttpServer(), { port, host })),
    );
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
        root: appRoot.pathname,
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
      Effect.provide(defaultServices({ probe })),
      Effect.provide(NodeHttpPlatform.layer),
    )
  : Layer.launch(production)
).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
