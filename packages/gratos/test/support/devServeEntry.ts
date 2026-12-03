// The app entry test/devServe.test.ts serves through serveDev: a small router, labelled with its
// generation (the `gratos-dev` query serveDev imports it at), whose service prints when it is
// released, and which can bring its own tracer.
import { Effect, Layer, Stream } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { printingTracer } from "./devServeTracer.ts";

const generation = new URL(import.meta.url).searchParams.get("gratos-dev") ?? "none";

/** Released with its generation; RELEASE_MS makes the release take that long. */
const resource = Layer.effectDiscard(
  Effect.addFinalizer(() =>
    Effect.sleep(Number(process.env["RELEASE_MS"] ?? "0")).pipe(
      Effect.andThen(Effect.sync(() => process.stdout.write(`released ${generation}\n`))),
    ),
  ),
);

const text = (body: string) => HttpServerResponse.text(body);

const routes = Layer.mergeAll(
  HttpRouter.add("GET", "/gen", Effect.succeed(text(generation)).pipe(Effect.withSpan("op"))),
  HttpRouter.add(
    "GET",
    "/slow",
    Effect.sleep("60 millis").pipe(Effect.andThen(Effect.succeed(text(generation)))),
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

/** The app, as its production layer would be: it serves itself (HttpRouter.serve). */
export const app = (options: { readonly tracer: boolean }) =>
  HttpRouter.serve(routes, { disableListenLog: true }).pipe(
    Layer.provide(resource),
    Layer.provide(options.tracer ? printingTracer("generation") : Layer.empty),
  );
