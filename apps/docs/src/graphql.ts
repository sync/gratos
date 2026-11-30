// The docs schema on gratos-server: the generated schema wrapped once by effectSchema, and the
// plugins in their documented order (incremental() for @defer and @stream; trustedDocuments(), so
// the server runs only the documents relay-compiler persisted, sent by documentId; reportErrors()
// before maskErrors(), so the report sees the unmasked errors). The host (src/host.ts) serves it on
// /graphql through effectRoute, and the route loaders run it in process through the same route.
import {
  createServer,
  gqlError,
  incremental,
  maskErrors,
  reportErrors,
  trustedDocuments,
} from "gratos-server";
import type { Server } from "gratos-server";
import { effect, effectSchema } from "gratos-server/effect";
import { Effect, Match } from "effect";
import type { Context } from "effect";
import type { GraphQLError, GraphQLSchema } from "graphql";

import { echoed, isAppError } from "./services/errors.ts";
import type { AppError } from "./services/errors.ts";
import type { Content } from "./services/Content.ts";
import type { Probe } from "./services/Probe.ts";
import type { SearchGate, SearchIndex } from "./services/SearchIndex.ts";

/**
 * The services resolvers may use: the fork context of every resolver provides them. SearchGate
 * is the tests' (SearchIndex.gated reads it; the host serves it at /__search-gate with the probe).
 */
export type Services = Content | Probe | SearchIndex | SearchGate;

/**
 * One error union, mapped with Match: a new tag fails this type check until it is mapped. A
 * caller's value is repeated at most ECHO_LIMIT characters long (`echoed`).
 */
const mapFailure = Match.type<AppError>().pipe(
  Match.tagsExhaustive({
    InvalidId: (error) =>
      gqlError(`No record has the id ${echoed(error.id)}`, 404, { code: "NOT_FOUND" }),
    InvalidPage: (error) => gqlError(error.reason, 400, { code: "BAD_USER_INPUT" }),
    MissingRecord: (error) =>
      gqlError(`The content index has no ${echoed(error.what)}`, 500, { code: "INTERNAL" }),
  }),
);

/**
 * The typed failures that answer a caller's input (an invalid id or cursor, a negative `first`).
 * MissingRecord is not one: it is broken content, a defect to report.
 */
const INPUT_FAILURES: ReadonlySet<AppError["_tag"]> = new Set(["InvalidId", "InvalidPage"]);

/** The errors `failure` made from an input failure, as the client gets them. */
const inputFailures = new WeakSet<object>();

/** The GraphQL error a typed failure becomes (effectSchema's `failure`). */
export const failure = (error: AppError): GraphQLError => {
  const mappedError = mapFailure(error);
  if (INPUT_FAILURES.has(error._tag)) {
    inputFailures.add(mappedError);
  }
  return mappedError;
};

/**
 * Whether `error`, as reportErrors() sees it (graphql-js wraps a resolver's error with its path,
 * as its originalError), is a typed failure that answers a caller's input (InvalidId,
 * InvalidPage), which `failure` mapped: expected, not a defect. A MissingRecord is not.
 */
export const isInputFailure = (error: GraphQLError): boolean =>
  inputFailures.has(error) ||
  (error.originalError !== undefined && inputFailures.has(error.originalError));

export interface ServerOptions {
  /**
   * The only documents the server runs, id to text: relay-compiler's persisted map
   * (src/host/persisted.ts). A request sends an id (`documentId`), never a query's text.
   */
  readonly documents: Readonly<Record<string, string>>;
  /** Receives every error of every result, unmasked. Default: the Effect logger. */
  readonly report?: ((error: GraphQLError) => void) | undefined;
}

export const makeServer = (
  schema: GraphQLSchema,
  services: Context.Context<Services>,
  options: ServerOptions,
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
      trustedDocuments({ documents: options.documents }),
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
