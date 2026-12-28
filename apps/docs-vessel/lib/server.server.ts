// The server's half: the site's GraphQL server, one for the process, which /graphql answers from
// and each page's loader runs its query on, in process. Its Effect services live in one runtime.
//
// On SIGTERM the open streams end at once: their clients subscribe again, to the next instance.
// Vessel then waits, up to 2.5 s, for the requests still running, and closes the runtime last.
import { resolve } from "node:path";

import { Effect, ManagedRuntime } from "effect";
import type { GratosSchema } from "gratos-server";
import { onShutdown } from "vessel-react/server";

import { graphqlContext } from "../../docs/app/context.ts";
import type { InProcessGraphQL } from "../../docs/app/context.ts";
import { getSchema } from "../../docs/src/generated/schema.ts";
import { makeServer } from "../../docs/src/graphql.ts";
import type { Services } from "../../docs/src/graphql.ts";
import { makePlaygroundServer, playgroundRoute } from "../../docs/src/playground/server.ts";
import { persistedDocuments } from "../../docs/src/host/persisted.ts";
import { servicesWith } from "../../docs/src/host/services.ts";
import { Content, readIndex } from "../../docs/src/services/Content.ts";
import { Probe } from "../../docs/src/services/Probe.ts";
import { SearchGate } from "../../docs/src/services/SearchIndex.ts";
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

const runtime = ManagedRuntime.make(
  servicesWith({ probe: probing, content: Content.layerFrom(index) }),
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

const graphql: InProcessGraphQL = {
  execute: async (request, read) => read(await server.handle(request)),
};

/** A page's data: where it is and, in its document, its loader's result. */
export interface PageData {
  readonly place: Place;
  /** Missing on a client navigation: the browser has loaded the page itself (lib/navigate.ts). */
  readonly loaded?: RouteData;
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
  const context = new RouterContextProvider();
  context.set(graphqlContext, graphql);
  return { place, loaded: await loader({ request, params, context }) };
};
