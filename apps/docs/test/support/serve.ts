// Serves the production build in this process, on NodeHttpServer with a port the OS picks: the
// host's own routes (src/host/app.ts) over build/server/index.js and build/client, with services
// the test builds (its own Probe), the schema it picks (the converter's tests serve the fixture
// schema: test/support/fixtures.ts) and, optionally, a recording tracer. Run
// `pnpm build` first (turbo's test task depends on build).
import { existsSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";

import { NodeHttpServer } from "@effect/platform-node";
import { Context, Effect, Exit, Layer, Scope } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import type { GratosSchema } from "gratos-server";
import type { GraphQLError } from "graphql";
import type { ServerBuild } from "react-router";

import { getSchema } from "../../src/generated/schema.ts";
import type { Services } from "../../src/graphql.ts";
import { routesLayer } from "../../src/host/app.ts";
import type { Deployment } from "../../src/host/deployment.ts";
import { asServerBuild } from "../../src/host/documents.ts";
import { Content } from "../../src/services/Content.ts";
import type { ContentIndex } from "../../src/services/Content.ts";
import { Probe } from "../../src/services/Probe.ts";
import { SearchGate } from "../../src/services/SearchIndex.ts";
import { servicesWith } from "../../src/host/app.ts";

export const appDir = new URL("../../", import.meta.url);
const buildFile = new URL("build/server/index.js", appDir);

export interface Served {
  readonly origin: string;
  readonly probe: Probe["Service"];
  /** The search's gate: SearchIndex.gated holds its second stage while it is closed. */
  readonly gate: SearchGate["Service"];
  /** Every error reportErrors() saw, unmasked. */
  readonly reported: Array<GraphQLError>;
  readonly close: () => Promise<void>;
}

export interface ServeOptions {
  /** The content index to serve. Default: the committed one (src/generated/content.json). */
  readonly content?: ContentIndex | undefined;
  readonly tracing?: Layer.Layer<never> | undefined;
  /** The services to run on, instead of the test's (a recording Probe). */
  readonly services?: Layer.Layer<Services> | undefined;
  /** The schema to serve. Default: the generated one. */
  readonly schema?: GratosSchema | undefined;
  /** The documents /graphql runs. Default: relay-compiler's persisted map, as the host's. */
  readonly documents?: Readonly<Record<string, string>> | undefined;
  /** The playground's response cap, in bytes. Default: the host's. */
  readonly playgroundMaxResponseBytes?: number | undefined;
  /** The playground's deadline, in ms. Default: the host's (PLAYGROUND_LIMITS.deadlineMs). */
  readonly playgroundDeadlineMs?: number | undefined;
  /** The deployment /healthz reports. Default: the host's, "unknown" for both. */
  readonly deployment?: Deployment | undefined;
  /** The static files' directory. Default: the build's (build/client). */
  readonly staticRoot?: string | undefined;
}

let build: Promise<ServerBuild> | undefined;
const loadBuild = () => {
  if (!existsSync(buildFile)) {
    throw new Error("No production build: run `pnpm build` in apps/docs first.");
  }
  return (build ??= import(buildFile.href).then(asServerBuild));
};

export const serve = async (options: ServeOptions = {}): Promise<Served> => {
  const reported: Array<GraphQLError> = [];
  const scope = Scope.makeUnsafe();
  const services = await Effect.runPromise(
    Layer.buildWithScope(
      options.services ??
        servicesWith({
          probe: true,
          content:
            options.content === undefined ? Content.layer : Content.layerFrom(options.content),
        }),
      scope,
    ),
  );
  const layer = HttpRouter.serve(
    routesLayer(options.schema ?? getSchema(), {
      mode: "production",
      load: loadBuild,
      staticRoot: options.staticRoot ?? new URL("build/client", appDir).pathname,
      documents: options.documents,
      playgroundMaxResponseBytes: options.playgroundMaxResponseBytes,
      playgroundDeadlineMs: options.playgroundDeadlineMs,
      deployment: options.deployment,
      report: (error) => {
        reported.push(error);
      },
    }),
    { disableLogger: true, disableListenLog: true },
  ).pipe(
    Layer.provide(Layer.succeedContext(services)),
    Layer.provide(options.tracing ?? Layer.empty),
    Layer.provideMerge(
      NodeHttpServer.layer(() => createHttpServer(), {
        port: 0,
        host: "127.0.0.1",
        gracefulShutdownTimeout: "50 millis",
      }),
    ),
  );
  const context = await Effect.runPromise(Layer.buildWithScope(layer, scope));
  const { address } = Context.get(context, HttpServer.HttpServer);
  if (address._tag === "UnixPathAddress") {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    throw new Error("expected a TCP address");
  }
  let closed: Promise<void> | undefined;
  return {
    origin: `http://127.0.0.1:${address.port}`,
    probe: Context.get(services, Probe),
    gate: Context.get(services, SearchGate),
    reported,
    close: () => (closed ??= Effect.runPromise(Scope.close(scope, Exit.void))),
  };
};

/** Polls `check` every 20 ms until it returns a value, or fails after `timeoutMs`. */
export const until = async <A>(
  check: () => A | undefined | Promise<A | undefined>,
  { timeoutMs = 5000, message = "timed out" }: { timeoutMs?: number; message?: string } = {},
): Promise<A> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(message);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
};
