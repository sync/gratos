// The playground's GraphQL route (docs/plan.html D7): /graphql/playground, a second createServer
// over the docs schema that runs any read-only query sent as text. /graphql keeps
// trustedDocuments(), so it still runs only the documents relay-compiler persisted; this server
// is the one route without it, and it is bounded instead:
//
// - Queries only. QueriesOnlyRule, a validation rule, refuses a subscription (400, QUERIES_ONLY)
//   before the core looks at the Accept header, so every client gets the same answer. The schema
//   has no mutation type, so validation already refuses a mutation; readOnly() refuses one too,
//   as defence in depth, and so does queriesOnly()'s onExecute.
// - Limits: a 32 KiB body (413), 1000 lexical tokens (a 400 syntax error), and maxDepth(8) (400,
//   MAX_DEPTH_EXCEEDED). The docs' own operations are 5 fields deep at most (the sidebar's
//   navigation.pages.edges.node.id, Page.related's edges); 8 leaves a margin of 3, and a test
//   checks every persisted operation against it.
// - A 5 s deadline per operation. The route builds the Request the core gets with a signal that
//   aborts at the deadline (or when the route is interrupted: the client left). The core takes an
//   abort of the Request's signal for the client leaving, so a deadline has the abort kind
//   `client`: the resolvers' fibers are interrupted with ClientAbort, and reportErrors() reports
//   nothing. A deadline before the answer gets a 504 (DEADLINE_EXCEEDED) instead of the core's
//   499; one after the first byte ends the stream without its closing delimiter.
// - At most 8 operations at once, over every transport (JSON, multipart/mixed, SSE): a ninth gets
//   a 429 with Retry-After: 1 (TOO_MANY_OPERATIONS). A slot is taken before the core reads the
//   request, and released by a finalizer on the request's Scope, which closes once the transport
//   is done with the response: on completion, on an abort (the client left, before or during the
//   body), on an error answer, and on the deadline. NodeHttpServer closes it as it ends the
//   response, so a client that reads one answer to its end and sends its next request finds the
//   slot free (a test sends 35 such requests through the last free slot).
// - maskErrors(), with reportErrors() before it, as /graphql has.
//
// Every connection holds at most 50 items, on every route, in the resolvers
// (src/schema/Connection.ts, MAX_PAGE_SIZE).
import {
  createServer,
  gqlError,
  incremental,
  maskErrors,
  maxDepth,
  readOnly,
  reportErrors,
  selectionDepth,
  withIncrementalDirectives,
} from "gratos-server";
import type { Plugin, Server } from "gratos-server";
import { effect, effectRoute, effectSchema } from "gratos-server/effect";
import { Effect } from "effect";
import type { Context, Scope } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import type { HttpServerError } from "effect/http";
import { GraphQLError, Kind, parse, specifiedRules, validate } from "graphql";
import type { GraphQLSchema, ValidationRule } from "graphql";

import { failure } from "./graphql.ts";
import type { Services } from "./graphql.ts";
import { isAppError } from "./services/errors.ts";

/** The playground's route, beside /graphql. */
export const PLAYGROUND_PATH = "/graphql/playground";

/** The playground's limits (docs/plan.html D7), which its page lists. */
export const PLAYGROUND_LIMITS = {
  /** The largest request body, in bytes: a larger one gets a 413. */
  maxBodyBytes: 32 * 1024,
  /** The most lexical tokens a document may have: more is a 400 syntax error. */
  maxTokens: 1000,
  /** The deepest field nesting: deeper is a 400, MAX_DEPTH_EXCEEDED. */
  maxDepth: 8,
  /** How long one operation may run, in milliseconds, before it is aborted. */
  deadlineMs: 5000,
  /** How many operations may run at once: one more gets a 429. */
  maxConcurrent: 8,
  /** The 429's Retry-After, in seconds. */
  retryAfterSeconds: 1,
} as const;

/** The deepest the docs' own operations go; maxDepth leaves this margin above it. */
export const DEPTH_MARGIN = 3;

/** Refuses every operation but a query (a subscription; a mutation, which the schema lacks). */
export const QueriesOnlyRule: ValidationRule = (context) => ({
  OperationDefinition(node) {
    if (node.operation !== "query") {
      context.reportError(
        new GraphQLError(`The playground runs queries only, not a ${node.operation}.`, {
          nodes: [node],
          extensions: { code: "QUERIES_ONLY" },
        }),
      );
    }
  },
});

/**
 * Queries only: QueriesOnlyRule in validation (a 400 for every client, before the core's
 * subscription Accept check), and the same refusal in onExecute, in case a document reaches
 * execution some other way.
 */
export const queriesOnly = (): Plugin => ({
  name: "queriesOnly",
  validationRules: [QueriesOnlyRule],
  onExecute: ({ operation }) => {
    if (operation.operation !== "query") {
      throw gqlError(`The playground runs queries only, not a ${operation.operation}.`, 400, {
        code: "QUERIES_ONLY",
      });
    }
    return undefined;
  },
});

export interface PlaygroundServerOptions {
  /** Receives every error of every result, unmasked. Default: the Effect logger. */
  readonly report?: ((error: GraphQLError) => void) | undefined;
}

/** The playground's server: the docs schema, any query as text, within PLAYGROUND_LIMITS. */
export const makePlaygroundServer = (
  schema: GraphQLSchema,
  services: Context.Context<Services>,
  options: PlaygroundServerOptions = {},
): Server => {
  const report =
    options.report ??
    ((error: GraphQLError) => {
      Effect.runForkWith(services)(Effect.logError("graphql error (playground)", error));
    });
  return createServer({
    schema: effectSchema(schema, { failure, isFailure: isAppError }),
    maxBodyBytes: PLAYGROUND_LIMITS.maxBodyBytes,
    maxTokens: PLAYGROUND_LIMITS.maxTokens,
    plugins: [
      incremental(),
      queriesOnly(),
      maxDepth(PLAYGROUND_LIMITS.maxDepth),
      readOnly(),
      effect({ context: services }),
      reportErrors((error) => {
        report(error);
      }),
      maskErrors(),
    ],
  });
};

/** A count of the operations running, which refuses one more than `max`. */
export interface Limiter {
  /** A release function for a new slot, or undefined when every slot is taken. */
  readonly tryAcquire: () => (() => void) | undefined;
  /** How many slots are taken. */
  readonly active: () => number;
}

export const makeLimiter = (max: number): Limiter => {
  let active = 0;
  return {
    tryAcquire: () => {
      if (active >= max) {
        return undefined;
      }
      active += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          active -= 1;
        }
      };
    },
    active: () => active,
  };
};

/** A GraphQL error answer of the route's own (the core never saw the request, or its 499). */
const errorAnswer = (
  status: number,
  message: string,
  code: string,
  headers: Record<string, string> = {},
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(
    { errors: [{ message, extensions: { code } }] },
    { status, headers, contentType: "application/graphql-response+json; charset=utf-8" },
  );

export interface PlaygroundRouteOptions {
  readonly limiter?: Limiter | undefined;
  /** Default PLAYGROUND_LIMITS.deadlineMs. */
  readonly deadlineMs?: number | undefined;
}

/**
 * The route handler: a slot of the limiter (else the 429), the deadline on the Request's signal,
 * then effectRoute(server). A method other than POST goes to the core as it is, for its 405.
 */
export const playgroundRoute = (server: Server, options: PlaygroundRouteOptions = {}) => {
  const route = effectRoute(server);
  const limiter = options.limiter ?? makeLimiter(PLAYGROUND_LIMITS.maxConcurrent);
  const deadlineMs = options.deadlineMs ?? PLAYGROUND_LIMITS.deadlineMs;
  return (
    req: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    HttpServerError.RequestError,
    Scope.Scope
  > =>
    Effect.gen(function* () {
      if (req.method !== "POST") {
        return yield* route(req);
      }
      const release = limiter.tryAcquire();
      if (release === undefined) {
        return errorAnswer(
          429,
          `The playground runs ${String(limiter.active())} operations at once: try again in a moment.`,
          "TOO_MANY_OPERATIONS",
          { "retry-after": String(PLAYGROUND_LIMITS.retryAfterSeconds) },
        );
      }
      const deadline = new AbortController();
      const timer = setTimeout(() => {
        deadline.abort(new DOMException("The playground's deadline passed.", "TimeoutError"));
      }, deadlineMs);
      // The request Scope closes once the transport is done with the response, however it ends.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          clearTimeout(timer);
          release();
        }),
      );
      const request = yield* HttpServerRequest.toWeb(req, { signal: deadline.signal });
      const response = yield* route(HttpServerRequest.fromWeb(request));
      if (deadline.signal.aborted && response.status === 499) {
        return errorAnswer(
          504,
          `The operation ran past the playground's ${String(deadlineMs / 1000)} s deadline.`,
          "DEADLINE_EXCEEDED",
        );
      }
      return response;
    });
};

/**
 * Why the playground would refuse `text` before running it, or nothing: a syntax error or more
 * than maxTokens tokens, a validation error (QueriesOnlyRule included, with @defer and @stream
 * declared as incremental() declares them), or a depth over maxDepth. The content pipeline links
 * a block to the playground only when this is empty.
 */
export const playgroundProblems = (schema: GraphQLSchema, text: string): ReadonlyArray<string> => {
  let document;
  try {
    document = parse(text, { maxLexicalTokens: PLAYGROUND_LIMITS.maxTokens });
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const errors = validate(withIncrementalDirectives(schema), document, [
    ...specifiedRules,
    QueriesOnlyRule,
  ]);
  if (errors.length > 0) {
    return errors.map((error) => error.message);
  }
  const problems: Array<string> = [];
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    const depth = selectionDepth(document, definition.selectionSet);
    if (depth > PLAYGROUND_LIMITS.maxDepth) {
      problems.push(
        `nested ${String(depth)} levels deep; the limit is ${String(PLAYGROUND_LIMITS.maxDepth)}`,
      );
    }
  }
  return problems;
};
