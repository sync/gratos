// The server's half: the site's GraphQL server, one for the process, which /graphql answers from
// and each page's loader runs its query on, in process. Its Effect services live in one runtime.
//
// Traces go where the site's go (apps/docs/src/tracing.ts). Vessel has nothing that runs around a
// request, so a document's trace starts at its loader (`ssr.load`), without React's render, and
// a GraphQL request's at its operation; neither has the HTTP span of the site's own host.
//
// On SIGTERM the open streams end at once: their clients subscribe again, to the next instance.
// Vessel then waits, up to 2.5 s, for the requests still running, and closes the runtime last,
// which sends the last traces.
import { resolve } from "node:path";

import { Effect, Layer, ManagedRuntime, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import type { GratosSchema } from "gratos-server";
import { onShutdown } from "vessel-react/server";

import { graphqlContext } from "../../docs/app/context.ts";
import { getSchema } from "../../docs/src/generated/schema.ts";
import { makeServer } from "../../docs/src/graphql.ts";
import type { Services } from "../../docs/src/graphql.ts";
import { makePlaygroundServer, playgroundRoute } from "../../docs/src/playground/server.ts";
import { inProcess } from "../../docs/src/host/inProcess.ts";
import { persistedDocuments } from "../../docs/src/host/persisted.ts";
import { servicesWith } from "../../docs/src/host/services.ts";
import { Content, readIndex } from "../../docs/src/services/Content.ts";
import { Probe } from "../../docs/src/services/Probe.ts";
import { SearchGate } from "../../docs/src/services/SearchIndex.ts";
import { tracingLayer } from "../../docs/src/tracing.ts";
import { FONTS } from "./fonts.server.ts";
import { answerWith } from "./playground.server.ts";
import type { LoaderFunctionArgs, Place } from "./router.tsx";
import { RouterContextProvider } from "./router.tsx";
import type { RouteData } from "./routes.ts";

/** Whether the test routes are on (/__probe, /__search-gate): the browser tests' server only. */
export const probing = process.env["DOCS_PROBE"] === "1";

// Vessel's bundle moves the site's modules, so the files they read are named from this app's folder,
// where Vessel runs.
const generated = (file: string) => resolve("../docs/src/generated", file);
const index = readIndex(generated("content.json"));

/** How long the last export may take: Vessel gives what it calls on shutdown 2 s in all. */
const LAST_EXPORT = "1500 millis";

const runtime = ManagedRuntime.make(
  servicesWith({ probe: probing, content: Content.layerFrom(index) }).pipe(
    Layer.provideMerge(
      tracingLayer({ shutdownTimeout: LAST_EXPORT }).pipe(Layer.provide(FetchHttpClient.layer)),
    ),
  ),
);
const services = await runtime.runPromise(Effect.context<Services>());
const schema: GratosSchema = getSchema();
export const server = makeServer(schema, services, {
  documents: persistedDocuments(generated("persisted-documents.json")),
});

const playground = makePlaygroundServer(schema, services);
/** Answers a request to /graphql/playground. */
export const answerPlayground = answerWith(services, playgroundRoute(playground));

process.once("SIGTERM", () => {
  server.control.closeStreams();
  playground.control.closeStreams();
});
onShutdown(() => runtime.dispose());

export const { probe, gate } = await runtime.runPromise(
  Effect.all({ probe: Probe, gate: SearchGate }),
);

/** A page's data: where it is and, in its document, its loader's result. */
export interface PageData {
  readonly place: Place;
  /** Missing on a client navigation: the browser has loaded the page itself (lib/navigate.ts). */
  readonly loaded?: RouteData;
  /** The fonts a document preloads. */
  readonly fonts?: ReadonlyArray<string>;
}

const slugs = new Set(index.pages.map((page) => page.slug));

/** The slug of a docs page, or a 404. */
export const existing = (slug: string): string => {
  if (!slugs.has(slug)) {
    // oxlint-disable-next-line typescript/only-throw-error -- Vessel answers a status this way.
    throw new Response("No such page.", { status: 404 });
  }
  return slug;
};

/** What a loader gave, or what it threw as its answer (a 404, say). */
type Outcome = { readonly loaded: RouteData } | { readonly thrown: unknown };

/** Whether a loader threw an answer: a Response, which is not a failure. */
const isAnswer = (error: unknown): boolean =>
  Predicate.hasProperty(error, "status") && Predicate.hasProperty(error, "headers");

/** Runs `loader`, with /graphql in process, in the document's span. */
const load = (
  loader: (args: LoaderFunctionArgs) => Promise<RouteData>,
  args: Omit<LoaderFunctionArgs, "context">,
): Promise<Outcome> =>
  Effect.runPromiseWith(services)(
    Effect.withSpan("ssr.load", {
      kind: "server",
      attributes: {
        "http.request.method": args.request.method,
        "url.path": new URL(args.request.url).pathname,
      },
    })(
      Effect.withFiber((fiber) =>
        Effect.promise(async () => {
          const context = new RouterContextProvider();
          context.set(graphqlContext, inProcess(server, fiber.context));
          try {
            return { loaded: await loader({ ...args, context }) };
          } catch (error) {
            if (isAnswer(error)) {
              return { thrown: error };
            }
            throw error;
          }
        }),
      ),
    ),
  );

/** Runs a route's loader for its document; a client navigation needs only the page's place. */
export const loadPage = async (
  request: Request,
  params: Readonly<Record<string, string>>,
  loader: (args: LoaderFunctionArgs) => Promise<RouteData>,
): Promise<PageData> => {
  const { pathname, search } = new URL(request.url);
  const place = { pathname, search, params };
  if (request.headers.get("accept") === "application/vnd.vessel+json") {
    return { place };
  }
  const outcome = await load(loader, { request, params });
  if ("thrown" in outcome) {
    // Vessel answers a status this way.
    throw outcome.thrown;
  }
  return { place, loaded: outcome.loaded, fonts: FONTS };
};
