// The boot module test/devServe.test.ts runs, as `gratos dev` runs an app's: serveDev on a real
// NodeHttpServer, with the test as the supervisor over IPC. TRACER puts a printing tracer at boot
// ("boot"), in each generation ("generation"), in both ("both"), or nowhere; tracing is turned off
// at boot for /untraced.
import { createServer } from "node:http";

import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node";
import { Layer } from "effect";
import { HttpMiddleware } from "effect/http";

import { serveDev } from "../../src/dev.ts";
import type { app } from "./devServeEntry.ts";
import { printingTracer } from "./devServeTracer.ts";

const mode = process.env["TRACER"] ?? "none";

const appLayer = serveDev({
  app: new URL("devServeEntry.ts", import.meta.url),
  layer: (entry: { readonly app: typeof app }) =>
    entry.app({ tracer: mode === "generation" || mode === "both" }),
});

appLayer.pipe(
  Layer.provide(mode === "boot" || mode === "both" ? printingTracer("boot") : Layer.empty),
  Layer.provide(HttpMiddleware.layerTracerDisabledForUrls(["/untraced"])),
  Layer.provide(NodeServices.layer),
  Layer.provide(
    NodeHttpServer.layer(() => createServer(), {
      port: Number(process.env["PORT"]),
      host: "127.0.0.1",
      gracefulShutdownTimeout: "100 millis",
    }),
  ),
  Layer.launch,
  NodeRuntime.runMain,
);
