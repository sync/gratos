// The GraphQL route run in process, for a document's loaders (docs/plan.html, "The SSR contract"):
// execute(request, read) builds an HttpServerRequest from the loader's Web Request (fromWeb) and
// runs effectRoute(server) on it, Effect.scoped, with the scope open until `read` has read the
// response (HttpServerResponse.toWeb) to its end. The run is tied to request.signal, which the
// loader sets to the document request's own signal.
import { Effect } from "effect";
import type { Context } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import type { Server } from "gratos-server";
import { effectRoute } from "gratos-server/effect";

import type { InProcessGraphQL } from "../../app/context.ts";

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
