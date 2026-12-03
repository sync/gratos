// The orders server on NodeHttpServer: `pnpm start` (production) or `pnpm dev` (live reload).
//
// `pnpm dev` runs `gratos dev --tsconfig src/tsconfig.json src/server.ts`: the supervisor
// regenerates src/generated/ on each save and runs this file with GRATOS_DEV=1. Here, serveDev
// (from gratos/dev, imported only then) serves the app from src/app.ts, a new copy of it on each
// save, in this same process; when the models, the app or its layer do not build, every request,
// on any path, answers 500 GRATOS_ERROR with the diagnostics until the next good save. This file
// and src/tracing.ts load once: an edit to either restarts the process. It imports src/app.ts
// only dynamically, so in dev nothing loads the app outside serveDev.
//
// A production start loads src/app.ts once and never loads the compiler or TypeScript.
//
// Tracing is optional: set OTEL_EXPORTER_OTLP_ENDPOINT to export every request's trace over OTLP
// (src/tracing.ts). Without it, the exporter is never loaded.
import { createServer as createHttpServer } from "node:http";

import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import type { app } from "./app.ts";
import { tracingLayer } from "./tracing.ts";

const dev = process.env["GRATOS_DEV"] === "1";

/** The OTLP tracer when OTEL_EXPORTER_OTLP_ENDPOINT is set, posting with fetch; otherwise none. */
const tracing = tracingLayer().pipe(Layer.provide(FetchHttpClient.layer));

/** The app: reloaded by serveDev on each save in dev, loaded once in production. */
const appLayer = dev
  ? Layer.unwrap(
      Effect.promise(() => import("gratos/dev")).pipe(
        Effect.map((gratos) =>
          gratos.serveDev({
            app: new URL("app.ts", import.meta.url),
            layer: (entry: { readonly app: typeof app }) => entry.app({ tracing }),
          }),
        ),
      ),
    )
  : Layer.unwrap(
      Effect.promise(() => import("./app.ts")).pipe(Effect.map((entry) => entry.app({ tracing }))),
    );

const httpServerLayer = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4000));
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"));
    return NodeHttpServer.layer(() => createHttpServer(), {
      port,
      host,
      // A dev restart waits for this process to exit: open subscriptions are dropped at once
      // (clients reconnect to the new process) instead of after the 20 s production default.
      gracefulShutdownTimeout: dev ? "100 millis" : undefined,
    });
  }),
);

appLayer.pipe(
  Layer.provide(NodeServices.layer),
  Layer.provide(httpServerLayer),
  Layer.launch,
  NodeRuntime.runMain,
);
