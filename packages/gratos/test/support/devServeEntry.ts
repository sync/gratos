// The app entry test/devServe.test.ts serves through serveDev: a small router, labelled with its
// generation (the `gratos-dev` query serveDev imports it at), whose service prints when it is
// released, and which can bring its own tracer.
import { Effect, Layer, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { printingTracer } from "./devServeTracer.ts";

const generation = new URL(import.meta.url).searchParams.get("gratos-dev") ?? "none";

/**
 * Released with its generation; RELEASE_MS makes the release take that long, and
 * FAIL_RELEASE=<generation> makes that generation's release fail.
 */
const resource = Layer.effectDiscard(
  Effect.addFinalizer(() =>
    Effect.sleep(Number(process.env["RELEASE_MS"] ?? "0")).pipe(
      Effect.andThen(
        process.env["FAIL_RELEASE"] === generation
          ? Effect.die(new Error(`generation ${generation} cannot be released`))
          : Effect.sync(() => process.stdout.write(`released ${generation}\n`)),
      ),
    ),
  ),
);

const text = (body: string) => HttpServerResponse.text(body);

const routes = Layer.mergeAll(
  HttpRouter.add("GET", "/gen", Effect.succeed(text(generation)).pipe(Effect.withSpan("op"))),
  HttpRouter.add(
    "GET",
    "/slow",
    // Prints when it starts, so the test switches generations only once this one is serving it.
    Effect.sync(() => process.stdout.write(`slow started ${generation}\n`)).pipe(
      Effect.andThen(Effect.sleep("60 millis")),
      Effect.andThen(Effect.succeed(text(generation))),
    ),
  ),
  HttpRouter.add(
    "GET",
    "/stream",
    Effect.succeed(
      HttpServerResponse.stream(
        Stream.concat(
          Stream.make(new TextEncoder().encode(`data: ${generation}\n\n`)),
          Stream.never,
        ),
        { contentType: "text/event-stream" },
      ),
    ),
  ),
  HttpRouter.add("GET", "/untraced", Effect.succeed(text(generation)).pipe(Effect.withSpan("op"))),
);

/** A server middleware that replaces the request: /old is served as /gen. */
const rewrite = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.updateService(effect, HttpServerRequest.HttpServerRequest, (request) =>
    request.url === "/old" ? request.modify({ url: "/gen" }) : request,
  );

/** The app, as its production layer would be: it serves itself (HttpRouter.serve). */
export const app = (options: { readonly tracer: boolean }) =>
  // SERVE_NOTHING=<generation>: that generation's layer serves nothing, and fails to release.
  process.env["SERVE_NOTHING"] === generation
    ? Layer.effectDiscard(
        Effect.addFinalizer(() => Effect.die(new Error(`generation ${generation} release failed`))),
      )
    : HttpRouter.serve(routes, { disableListenLog: true, middleware: rewrite }).pipe(
        Layer.provide(resource),
        Layer.provide(options.tracer ? printingTracer("generation") : Layer.empty),
      );
