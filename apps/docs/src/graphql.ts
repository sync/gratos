// The docs schema on gratos-server: the generated schema wrapped once by effectSchema, and the
// plugins in their documented order (incremental() for @defer and @stream; reportErrors() before
// maskErrors(), so the report sees the unmasked errors). The host (src/host.ts) serves it on
// /graphql through effectRoute, and the route loaders run it in process through the same route.
import { createServer, gqlError, incremental, maskErrors, reportErrors } from "gratos-server";
import type { Server } from "gratos-server";
import { effect, effectSchema } from "gratos-server/effect";
import { Effect, Match } from "effect";
import type { Context } from "effect";
import type { GraphQLError, GraphQLSchema } from "graphql";

import { isAppError } from "./services/errors.ts";
import type { AppError } from "./services/errors.ts";
import type { Pages } from "./services/Pages.ts";
import type { Probe } from "./services/Probe.ts";

/** The services resolvers may use: the fork context of every resolver provides them. */
export type Services = Pages | Probe;

/** One error union, mapped with Match: a new tag fails this type check until it is mapped. */
export const failure = Match.type<AppError>().pipe(
  Match.tagsExhaustive({
    InvalidId: (error) => gqlError(`No record has the id ${error.id}`, 404, { code: "NOT_FOUND" }),
  }),
);

export interface ServerOptions {
  /** Receives every error of every result, unmasked. Default: the Effect logger. */
  readonly report?: ((error: GraphQLError) => void) | undefined;
}

export const makeServer = (
  schema: GraphQLSchema,
  services: Context.Context<Services>,
  options: ServerOptions = {},
): Server => {
  const report =
    options.report ??
    ((error: GraphQLError) => {
      Effect.runForkWith(services)(Effect.logError("graphql error", error));
    });
  return createServer({
    schema: effectSchema(schema, { failure, isFailure: isAppError }),
    plugins: [
      incremental(),
      // `context`: resolvers find the app's services also when the server is used without a
      // route (makeServer(...).handle(request) in a test); a route forks with its own context.
      effect({ context: services }),
      reportErrors((error) => {
        report(error);
      }),
      maskErrors(),
    ],
  });
};
