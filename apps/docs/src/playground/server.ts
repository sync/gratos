// The playground's GraphQL route (docs/plan.html D7): /graphql/playground, a second createServer
// over the docs schema that runs any read-only query sent as text. /graphql keeps
// trustedDocuments(), so it still runs only the documents relay-compiler persisted; this server
// is the one route without it, and it is bounded instead:
//
// - Queries only. QueriesOnlyRule, a validation rule, refuses a subscription (400, QUERIES_ONLY)
//   before the core looks at the Accept header, so every client gets the same answer. The schema
//   has no mutation type, so validation already refuses a mutation; readOnly() refuses one too,
//   as defence in depth, and so does queriesOnly()'s onExecute.
// - Limits: a 32 KiB body (413), 1000 lexical tokens (a 400 syntax error), aliases of 32
//   characters at most (maxAliasLength(): a 400 validation error, ALIAS_TOO_LONG, since the answer
//   repeats a key once per list item and the cost estimate counts a field 1), and maxDepth(8) (400,
//   MAX_DEPTH_EXCEEDED). The docs' own operations are 5 fields deep at most (the sidebar's
//   navigation.pages.edges.node.id, Page.related's edges); 8 leaves a margin of 3, and a test
//   checks every persisted operation against it. And maxDeferred(8) (400, TOO_MANY_DEFERRED): at
//   most 8 @defer and @stream, one in a fragment counted each time it is spread.
// - The v0.2 incremental format only, the one the page asks for: v02Only() refuses Relay's, whose
//   flat payloads are larger (406, NOT_ACCEPTABLE).
// - A 5 s deadline per request, from reading its body to writing its answer. The route builds the
//   Request the core gets with a signal that aborts at the deadline (or when the route is
//   interrupted: the client left), and with the body the route has read; a read still waiting for
//   more then loses the race against the deadline. The core takes an abort of the Request's signal for the client
//   leaving, so a deadline has the abort kind `client`: the resolvers' fibers are interrupted with
//   ClientAbort, and reportErrors() reports nothing. A deadline before the answer gets a 504
//   (DEADLINE_EXCEEDED) at once, whatever the core is waiting for; one after the first byte ends
//   the stream without its closing delimiter. A transport still writing DEADLINE_GRACE_MS after
//   the deadline (a client that stopped reading: the writer waits for the socket to drain) is
//   interrupted, which destroys the response, so the request's Scope closes and its slot is free.
//   The 504 has `Connection: close`: Node closes the connection once it is written, so a body
//   still trickling in holds no keep-alive socket, and no later request is read from it.
// - At most 8 operations at once, over every transport (JSON, multipart/mixed, SSE): a ninth gets
//   a 429 with Retry-After: 1 (TOO_MANY_OPERATIONS). A slot is taken once the route has read the
//   body, so a client that never finishes sending one holds none (nor does a body that says it is
//   too large, refused unread). A finalizer on the request's Scope releases it; the Scope closes
//   once the transport is done with the response: on completion, on an abort (the client left), on
//   an error answer, and on the deadline. NodeHttpServer closes it as it ends the response, so a
//   client that reads one answer to its end and sends its next request finds the slot
//   free (a test sends 35 such requests through the last free slot).
// - A cost budget. maxCost() estimates an operation before it runs (src/playground/cost.ts: every
//   field 1, a large field its size in KiB, a list times its length, with the request's
//   variables) and refuses one over PLAYGROUND_LIMITS.maxCost (400, QUERY_TOO_COSTLY). It is an
//   onExecute step, not a validation rule: validation is cached by text, before the variables are
//   known, and a `first` may come from one.
// - A response cap. maxResponseBytes() counts the bytes of the answer as the transport reads
//   them, and ends it before the chunk that would leave no room for a last error within
//   PLAYGROUND_LIMITS.maxResponseBytes, with that error (RESPONSE_TOO_LARGE): a multipart part or
//   an SSE event, or, for JSON (one chunk, so nothing has been sent yet), the error as the whole
//   answer. The answer, its last error included, is never over the cap.
// - maskErrors(), with reportErrors() before it, as /graphql has. reportErrors() reports internal
//   errors only (isReported: a defect, or a MissingRecord, which is broken content), never a
//   request error (syntax, validation, variables, an unknown operation, a limit) or an input
//   failure (an invalid id or cursor, InvalidPage). The app's messages repeat a caller's value at
//   most 64 characters long (src/services/errors.ts), and boundErrors() cuts every message sent
//   at PLAYGROUND_LIMITS.maxMessageLength (300) characters, then "…", keeping its code and path:
//   graphql's own may quote the caller's input whole.
//
// Every connection holds at most 50 items, on every route, in the resolvers
// (src/schema/Connection.ts, MAX_PAGE_SIZE). The limits are src/playground/limits.ts, and the
// validation rule src/playground/rules.ts.
import {
  createServer,
  gqlError,
  incremental,
  INCREMENTAL_SPEC,
  INCREMENTAL_SPEC_RELAY,
  isUnexpectedError,
  mapPayloadErrors,
  maskErrors,
  maxDepth,
  payloadErrors,
  readOnly,
  reportErrors,
} from "gratos-server";
import type { GqlResultError, GratosSchema, Plugin, Server } from "gratos-server";
import { effect, effectRoute, effectSchema } from "gratos-server/effect";
import { Effect, Predicate } from "effect";
import type { Context, Scope } from "effect";
import { HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http";

import { failure, isInputFailure } from "../graphql.ts";
import type { Services } from "../graphql.ts";
import { echoed, isAppError } from "../services/errors.ts";
import { operationCost } from "./cost.ts";
import { PLAYGROUND_LIMITS } from "./limits.ts";
import { deferredCount, MaxAliasLengthRule, QueriesOnlyRule } from "./rules.ts";

/**
 * Queries only: QueriesOnlyRule in validation (a 400 for every client, before the core's
 * subscription Accept check), and the same refusal in onExecute, in case a document reaches
 * execution some other way.
 */
export { PLAYGROUND_LIMITS, PLAYGROUND_PATH } from "./limits.ts";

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

/** Short keys: MaxAliasLengthRule, a 400 (ALIAS_TOO_LONG) for an alias over maxAliasLength. */
export const maxAliasLength = (): Plugin => ({
  name: "maxAliasLength",
  validationRules: [MaxAliasLengthRule],
});

/** Refuses an operation with more than `limit` @defer and @stream (deferredCount): a 400. */
export const maxDeferred = (limit: number): Plugin => ({
  name: "maxDeferred",
  onExecute: ({ document, operation }) => {
    const deferred = deferredCount(document, operation);
    if (deferred > limit) {
      throw gqlError(
        `The operation uses @defer and @stream ${String(deferred)} times; the limit is ${String(limit)}.`,
        400,
        { code: "TOO_MANY_DEFERRED" },
      );
    }
    return undefined;
  },
});

/** Refuses a request that asks for Relay's incremental format (INCREMENTAL_SPEC_RELAY): a 406. */
export const v02Only = (): Plugin => ({
  name: "v02Only",
  onRequest: (request) => {
    const accept = request.headers.get("accept") ?? "";
    // Wider than the core's own reading of the header, quoted parameters included: no range the
    // core takes for Relay's format lacks the word.
    if (!accept.replaceAll("\\", "").toLowerCase().includes(INCREMENTAL_SPEC_RELAY)) {
      return undefined;
    }
    return Response.json(
      {
        errors: [
          {
            message: `The playground sends @defer and @stream as incrementalSpec=${INCREMENTAL_SPEC} only.`,
            extensions: { code: "NOT_ACCEPTABLE" },
          },
        ],
      },
      { status: 406 },
    );
  },
});

/**
 * Refuses an operation whose estimated cost (src/playground/cost.ts, with the request's variables)
 * is over `limit`: a 400, QUERY_TOO_COSTLY, before anything runs.
 */
export const maxCost = (limit: number): Plugin => ({
  name: "maxCost",
  onExecute: ({ schema, document, operation, variables }) => {
    const cost = operationCost(schema, document, operation, variables);
    if (cost > limit) {
      throw gqlError(
        `The operation's estimated cost is ${cost.toLocaleString("en")}; the limit is ${limit.toLocaleString("en")}.`,
        400,
        { code: "QUERY_TOO_COSTLY" },
      );
    }
    return undefined;
  },
});

const encoder = new TextEncoder();

/** The error that ends an answer larger than `limit` bytes. */
const tooLarge = (limit: number) => ({
  message: `The answer is larger than the playground's ${String(limit / 1024 / 1024)} MiB limit.`,
  extensions: { code: "RESPONSE_TOO_LARGE" },
});

/**
 * What ends an answer of `contentType` in place of the chunk that passes the cap: a last part (the
 * opening delimiter first when nothing was sent), a last event, or, for JSON, the whole answer;
 * undefined when the format has no room for one (JSON that has started).
 */
const lastChunk = (contentType: string, limit: number, started: boolean): string | undefined => {
  const errors = [tooLarge(limit)];
  if (contentType.startsWith("multipart/mixed")) {
    const part = JSON.stringify({ errors, hasNext: false });
    return `${started ? "" : "\r\n---"}\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${part}\r\n-----\r\n`;
  }
  if (contentType.startsWith("text/event-stream")) {
    return `event: next\ndata: ${JSON.stringify({ errors })}\n\nevent: complete\ndata:\n\n`;
  }
  return started ? undefined : JSON.stringify({ data: null, errors });
};

/**
 * Ends every answer before the chunk that would leave no room for its last error within `limit`
 * bytes, with lastChunk in its place, and cancels the core's body (its executor stops, as when the
 * client leaves). Every chunk sent leaves room for that last chunk, so the answer, its last error
 * included, is never over `limit`. The body is wrapped, not replaced, and pulled only on demand, as
 * the core's.
 */
export const maxResponseBytes = (limit: number): Plugin => ({
  name: "maxResponseBytes",
  onResponse: (response) => {
    const { body } = response;
    if (body === null || response.status === 0) {
      return undefined;
    }
    const contentType = response.headers.get("content-type") ?? "";
    // The last chunk once something was sent (none for JSON): every chunk leaves room for it.
    const reserve = encoder.encode(lastChunk(contentType, limit, true) ?? "").byteLength;
    const reader = body.getReader();
    let sent = 0;
    const capped = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          let read;
          try {
            read = await reader.read();
          } catch (error) {
            controller.error(error);
            return;
          }
          if (read.done) {
            controller.close();
            return;
          }
          if (sent + read.value.byteLength + reserve <= limit) {
            sent += read.value.byteLength;
            controller.enqueue(read.value);
            return;
          }
          // Within the reserve: hold the chunks. If the answer ends within the limit, they are
          // sent as they are and it needs no error; if it would pass the limit, they are dropped
          // for the last error, for which everything sent so far left room.
          const held: Array<Uint8Array> = [];
          let heldBytes = 0;
          let chunk: Uint8Array | undefined = read.value;
          while (chunk !== undefined && sent + heldBytes + chunk.byteLength <= limit) {
            held.push(chunk);
            heldBytes += chunk.byteLength;
            let next;
            try {
              next = await reader.read();
            } catch (error) {
              controller.error(error);
              return;
            }
            chunk = next.done ? undefined : next.value;
          }
          if (chunk === undefined) {
            for (const part of held) {
              controller.enqueue(part);
            }
            controller.close();
            return;
          }
          reader.cancel().catch(() => {});
          const last = lastChunk(contentType, limit, sent > 0);
          if (last === undefined) {
            // A body that has started and has no room for an error: it must not look complete.
            controller.error(new Error(tooLarge(limit).message));
            return;
          }
          controller.enqueue(encoder.encode(last));
          controller.close();
        },
        cancel: (reason) => reader.cancel(reason),
      },
      { highWaterMark: 0 },
    );
    return new Response(capped, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  },
});

/** `error` with its message cut at `limit` characters (`echoed`), its path, locations and code kept. */
const boundError = (error: GqlResultError, limit: number): GqlResultError => {
  const message = echoed(error.message, limit);
  return message === error.message ? error : { ...error, message };
};

/** A JSON answer (`text`) with each of its errors' messages cut at `limit` characters. */
const boundAnswer = (text: string, limit: number): string => {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    return text;
  }
  if (!Predicate.hasProperty(answer, "errors") || !Array.isArray(answer.errors)) {
    return text;
  }
  const errors: ReadonlyArray<unknown> = answer.errors;
  return JSON.stringify({
    ...answer,
    errors: errors.map((error) =>
      Predicate.hasProperty(error, "message") && typeof error.message === "string"
        ? { ...error, message: echoed(error.message, limit) }
        : error,
    ),
  });
};

/**
 * Cuts every error message the playground sends at `limit` characters, then "…", keeping its
 * code, path and locations: a request error may quote the caller's input whole (a variable that
 * does not coerce, an unknown operation name, a string in a syntax or validation error).
 *
 * - `onResult` bounds every payload's errors: a result, each incremental payload.
 * - `onResponse` bounds the answers that never reach the result hooks: the request errors the
 *   core answers before execution (syntax, validation, an unknown operation name, a refusal), as
 *   JSON or, for an SSE-only client, as one `next` event. Such an answer is small and ends at
 *   once, so it is read whole and rewritten. An answer whose request reached the result hooks is
 *   left as it is: they ran first, on every transport.
 */
export const boundErrors = (limit: number): Plugin => {
  const executed = new WeakSet<Request>();
  return {
    name: "boundErrors",
    onResult: (payload, _ctx, request) => {
      executed.add(request);
      if (payloadErrors(payload).every((error) => error.message.length <= limit)) {
        return undefined;
      }
      return mapPayloadErrors(payload, (error) => boundError(error, limit));
    },
    onResponse: (response, request) => {
      const { body } = response;
      if (body === null || executed.has(request)) {
        return undefined;
      }
      const contentType = response.headers.get("content-type") ?? "";
      const events = contentType.startsWith("text/event-stream");
      if (!events && !/^application\/(?:graphql-response\+)?json/.test(contentType)) {
        return undefined;
      }
      const reader = body.getReader();
      const decoder = new TextDecoder();
      const rewritten = new ReadableStream<Uint8Array>(
        {
          pull: async (controller) => {
            let text = "";
            try {
              for (;;) {
                const read = await reader.read();
                if (read.done) {
                  break;
                }
                text += decoder.decode(read.value, { stream: true });
              }
            } catch (error) {
              controller.error(error);
              return;
            }
            text += decoder.decode();
            // SSE lines end at CR or LF only: JSON may hold U+2028 and U+2029 as they are.
            const bounded = events
              ? text
                  .split(/(\r\n|\r|\n)/)
                  .map((line) =>
                    line.startsWith("data: ")
                      ? `data: ${boundAnswer(line.slice("data: ".length), limit)}`
                      : line,
                  )
                  .join("")
              : boundAnswer(text, limit);
            controller.enqueue(encoder.encode(bounded));
            controller.close();
          },
          cancel: (reason) => reader.cancel(reason),
        },
        { highWaterMark: 0 },
      );
      const headers = new Headers(response.headers);
      headers.delete("content-length");
      return new Response(rewritten, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
  };
};

/**
 * Whether the playground reports `error`: an internal one only. An unexpected error (a defect a
 * resolver threw), or a field error that is not an input failure (a MissingRecord: broken
 * content). Never a request error (syntax, validation, a variable that does not coerce, an unknown
 * operation, a limit), nor an invalid id or cursor: answers to the caller's input.
 */
export const isReported = (error: GqlResultError): boolean =>
  isUnexpectedError(error) || (error.path !== undefined && !isInputFailure(error));

export interface PlaygroundServerOptions {
  /** Receives every error of every result, unmasked. Default: the Effect logger. */
  readonly report?: ((error: GqlResultError) => void) | undefined;
  /** The response cap, in bytes. Default PLAYGROUND_LIMITS.maxResponseBytes (a test raises it). */
  readonly maxResponseBytes?: number | undefined;
}

/** The playground's server: the docs schema, any query as text, within PLAYGROUND_LIMITS. */
export const makePlaygroundServer = (
  schema: GratosSchema,
  services: Context.Context<Services>,
  options: PlaygroundServerOptions = {},
): Server => {
  const report =
    options.report ??
    ((error: GqlResultError) => {
      Effect.runForkWith(services)(Effect.logError("graphql error (playground)", error));
    });
  return createServer({
    schema: effectSchema(schema, { failure, isFailure: isAppError }),
    maxBodyBytes: PLAYGROUND_LIMITS.maxBodyBytes,
    maxTokens: PLAYGROUND_LIMITS.maxTokens,
    documentCacheSize: PLAYGROUND_LIMITS.documentCacheSize,
    plugins: [
      v02Only(),
      incremental(),
      queriesOnly(),
      maxAliasLength(),
      maxDepth(PLAYGROUND_LIMITS.maxDepth),
      maxDeferred(PLAYGROUND_LIMITS.maxDeferred),
      maxCost(PLAYGROUND_LIMITS.maxCost),
      readOnly(),
      effect({ context: services }),
      // Internal errors only (isReported): a MissingRecord (broken content) or a defect, never a
      // request error or an invalid id or cursor. The report's message is bounded too.
      reportErrors((error) => {
        if (isReported(error)) {
          report(boundError(error, PLAYGROUND_LIMITS.maxMessageLength));
        }
      }),
      maskErrors(),
      boundErrors(PLAYGROUND_LIMITS.maxMessageLength),
      maxResponseBytes(options.maxResponseBytes ?? PLAYGROUND_LIMITS.maxResponseBytes),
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

/**
 * How long a transport still writing at the deadline gets to end the response the core ended
 * then, before the route destroys it.
 */
export const DEADLINE_GRACE_MS = 250;

/**
 * `body`, read whole: to its end, or past `limit` bytes, which is enough for the core to refuse it
 * (413). Undefined when it cannot be read. The source is left as it is (cancelling it could close
 * the connection before the answer), and the transport discards its rest.
 */
const readBody = async (
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> => {
  const chunks: Array<Uint8Array> = [];
  let received = 0;
  try {
    const reader = body?.getReader();
    while (reader !== undefined && received <= limit) {
      const read = await reader.read();
      if (read.done) {
        break;
      }
      chunks.push(read.value);
      received += read.value.byteLength;
    }
  } catch {
    return undefined;
  }
  return Buffer.concat(chunks);
};

export interface PlaygroundRouteOptions {
  readonly limiter?: Limiter | undefined;
  /** Default PLAYGROUND_LIMITS.deadlineMs. */
  readonly deadlineMs?: number | undefined;
}

/**
 * The route handler: the deadline on the whole request (its body, the operation, and the
 * transport's writing of the answer), a slot of the limiter once the body is read (else the 429),
 * then effectRoute(server). A method other than POST goes to the core as it is, for its 405.
 */
export const playgroundRoute = (server: Server, options: PlaygroundRouteOptions = {}) => {
  const route = effectRoute(server);
  const limiter = options.limiter ?? makeLimiter(PLAYGROUND_LIMITS.maxConcurrent);
  const deadlineMs = options.deadlineMs ?? PLAYGROUND_LIMITS.deadlineMs;
  // `Connection: close`: a body may still be coming in (the deadline cut its read short), and the
  // connection must not wait for it to serve another request. Node closes the socket once the
  // answer is written.
  const deadlineAnswer = () =>
    errorAnswer(
      504,
      `The operation ran past the playground's ${String(deadlineMs / 1000)} s deadline.`,
      "DEADLINE_EXCEEDED",
      { connection: "close" },
    );
  return (
    req: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    HttpServerError.RequestError,
    Scope.Scope
  > =>
    Effect.withFiber((fiber) =>
      Effect.gen(function* () {
        if (req.method !== "POST") {
          return yield* route(req);
        }
        let release: (() => void) | undefined;
        // A deadline its own timer aborts, with a TimeoutError reason: not the fiber's interruption,
        // which is all Effect.abortSignal follows.
        // oxlint-disable-next-line effecttsgo/abort-controller-in-effect
        const deadline = new AbortController();
        let grace: ReturnType<typeof setTimeout> | undefined;
        const timer = setTimeout(() => {
          deadline.abort(new DOMException("The playground's deadline passed.", "TimeoutError"));
          // The abort ends the core's work and its body; a transport still writing after the
          // grace waits on a client that stopped reading. Interrupting the request fiber (this
          // one: the route runs on it, and so does the transport's write) destroys the response.
          grace = setTimeout(() => {
            fiber.interruptUnsafe(fiber.id, HttpServerError.ClientAbort.annotation);
          }, DEADLINE_GRACE_MS);
        }, deadlineMs);
        // The request Scope closes once the transport is done with the response, however it ends.
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            clearTimeout(timer);
            clearTimeout(grace);
            release?.();
          }),
        );
        const source = yield* HttpServerRequest.toWeb(req);
        const limit = PLAYGROUND_LIMITS.maxBodyBytes;
        const run = Effect.gen(function* () {
          // One that says it is too large is not read: the core refuses it by its Content-Length.
          const tooLarge = Number(source.headers.get("content-length")) > limit;
          const body = tooLarge
            ? new Uint8Array()
            : yield* Effect.promise(() => readBody(source.body, limit));
          if (body === undefined) {
            return errorAnswer(400, "The request body could not be read.", "BAD_REQUEST");
          }
          release = tooLarge ? undefined : limiter.tryAcquire();
          if (release === undefined && !tooLarge) {
            return errorAnswer(
              429,
              `The playground runs ${String(limiter.active())} operations at once: try again in a moment.`,
              "TOO_MANY_OPERATIONS",
              { "retry-after": String(PLAYGROUND_LIMITS.retryAfterSeconds) },
            );
          }
          const request = new Request(source.url, {
            method: source.method,
            headers: source.headers,
            signal: deadline.signal,
            body,
          });
          return yield* route(HttpServerRequest.fromWeb(request));
        });
        // The deadline answers at once, whatever the route waits for (a body, the operation).
        const expired = Effect.callback<HttpServerResponse.HttpServerResponse>((resume) => {
          const answer = () => {
            resume(Effect.sync(deadlineAnswer));
          };
          if (deadline.signal.aborted) {
            answer();
            return;
          }
          deadline.signal.addEventListener("abort", answer, { once: true });
          return Effect.sync(() => {
            deadline.signal.removeEventListener("abort", answer);
          });
        });
        const response = yield* Effect.raceFirst(run, expired);
        // The core took the deadline's abort for the client leaving.
        return deadline.signal.aborted && response.status === 499 ? deadlineAnswer() : response;
      }),
    );
};
