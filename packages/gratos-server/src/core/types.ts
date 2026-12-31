// The hook contract of the server core (docs/plan.html, M4a "Contract types"). The core has no
// Effect dependency: everything here is plain TypeScript over Web standards. The schema, the
// documents and the rules are the engine's (`gratos-server/graphql`).

import type { Document, Operation, Schema, ValidationRule } from "../engine/graphql.ts";
import type { GratosSchema } from "../engine/gratosSchema.ts";
import type { PromiseOrValue } from "../engine/promise.ts";
import type { GqlResult, GqlResultError } from "../engine/result.ts";

export type { PromiseOrValue };

/** A JSON value, as `JSON.parse` returns it. */
export type JsonValue = null | boolean | number | string | ReadonlyArray<JsonValue> | JsonObject;

/** A JSON object, as `JSON.parse` returns it. */
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/** The GraphQL-over-HTTP request parameters, as read from the JSON body. */
export interface Params {
  readonly query?: string | undefined;
  /**
   * The id of a persisted (trusted) document, a top-level string member as in the GraphQL over
   * HTTP persisted documents proposal. The core only reads it: a request that sends it with a
   * `query` is a 400, and one that sends anything but a string in it is a 400. A plugin turns it
   * into a query in `onParams` (`trustedDocuments()`); without one, a request with a
   * `documentId` and no `query` gets the "no query" 400.
   */
  readonly documentId?: string | undefined;
  readonly operationName?: string | undefined;
  readonly variables?: JsonObject | undefined;
  readonly extensions?: JsonObject | undefined;
}

/** The phases the core reports to `onPhase`. */
export type PhaseName = "parse" | "validate";

/** One finished phase, in `performance.now()` milliseconds. */
export interface Phase {
  readonly name: PhaseName;
  readonly start: number;
  readonly end: number;
}

/** What `onExecute` receives, to read only. */
export interface ExecuteInput {
  /** The engine's schema, the one the operation runs on. */
  readonly schema: Schema;
  /** The selected operation, resolved by the core after the document cache and before context. */
  readonly operation: Operation;
  readonly document: Document;
  /** The document's text, exactly as it was validated. */
  readonly query: string;
  /** The variables the client sent, not checked yet. */
  readonly variables: JsonObject | undefined;
  /** The operation name the client sent (not the name in the document). */
  readonly operationName: string | undefined;
  /**
   * A stable identity for (schema generation, query text, selected operation name), for as long
   * as the document stays in the cache. Plugins key their per-operation state on it (a
   * `WeakMap<object, State>`), so a document holding a mutation and a query never shares state.
   */
  readonly operationKey: object;
  /** The incoming Request (the same object every hook sees; the core never clones it). */
  readonly request: Request;
}

/** What `onServer` receives, once, when the server is created. */
export interface ServerInit {
  readonly schema: GratosSchema;
  readonly control: ServerControl;
}

/** What `onReady` receives: a schema the server is about to serve, and how it validates. */
export interface ReadySchema {
  /** The engine's schema, built from the `GratosSchema`. */
  readonly schema: Schema;
  /**
   * Checks a document as the server checks a request's on that schema: its syntax, `maxTokens`,
   * GraphQL's own rules, every plugin's `validationRules`, and no @defer or @stream on a
   * mutation. Returns no error for a document the server accepts.
   */
  readonly validate: (query: string) => ReadonlyArray<GqlResultError>;
}

/**
 * A server plugin. Every hook is optional; hook lists are built once at startup, so a hook that
 * no plugin defines costs nothing. `onPhase`, `onExecute` and `onResult` run in the hot loop and
 * must be synchronous; every other hook may return a Promise.
 *
 * Ordering: `apq()` first; `reportErrors()` before `maskErrors()`, so the report sees the unmasked
 * errors. Refusals do not depend on order: every onExecute hook runs before anything executes.
 *
 * Body rule: a plugin that replaces the Response in `onResponse` must keep `res.body`, either
 * reusing it (`new Response(res.body, …)`) or wrapping it in a pass-through stream. It must never
 * drop it, because body wrappers (such as the Effect layer's span end) depend on it. With that
 * rule, plugin order does not matter for body wrappers. A wrapping stream should pull on demand
 * (`highWaterMark: 0`) and forward `cancel` to the original body, so a client that leaves reaches
 * the core (whose signal a body cancel aborts).
 */
export interface Plugin<Ctx = unknown> {
  readonly name?: string;
  /**
   * Validation rules run with GraphQL's own rules on every document the cache does not hold
   * yet. Read once, at startup. (The core adds `NoIncrementalMutationsRule` itself on a schema that
   * declares @defer or @stream.)
   */
  readonly validationRules?: ReadonlyArray<ValidationRule>;
  /** Once, at startup. May replace the schema through `control.replaceSchema`. */
  readonly onServer?: (init: ServerInit) => PromiseOrValue<void>;
  /**
   * Checks a schema before the server serves it, and throws to refuse it. Synchronous: it returns
   * `undefined` (not `void`), so an async hook does not typecheck. It runs once at startup,
   * inside the startup barrier, on the schema startup leaves once every `onServer` hook has
   * settled (`incremental()`'s directives included; a `replaceSchema` made during startup does
   * not run it). A refusal then throws from `createServer` when startup is synchronous, and fails
   * the startup otherwise (logged once; every request gets a 500). After startup,
   * `control.replaceSchema(next)` runs every `onReady` on `next` first: a refusal keeps the
   * current schema and generation serving, and `replaceSchema` rethrows it.
   */
  readonly onReady?: (ready: ReadySchema) => undefined;
  /** First, at `handle()` entry. Returning a Response answers the request (onResponse still runs). */
  readonly onRequest?: (request: Request) => PromiseOrValue<Response | undefined | void>;
  /**
   * After the body is read, before the "no query" check (so APQ hash-only requests get here).
   * Returns replacement params, or nothing. A throw becomes a 400 GraphQL error response
   * (always 400, even for a `gqlError` with another status; the error's extensions are kept).
   * Like every request error, it goes to a client that accepts text/event-stream and no JSON
   * type as a GraphQL-over-SSE `next` event, then `complete`, with a 200.
   */
  readonly onParams?: (
    params: Params,
    request: Request,
  ) => PromiseOrValue<Params | undefined | void>;
  /**
   * A finished phase (parse and validate, on a cache miss). Synchronous: it
   * returns `undefined` (not `void`), so an async hook, whose rejection nobody would handle, does
   * not typecheck.
   */
  readonly onPhase?: (phase: Phase, request: Request) => undefined;
  /**
   * After the context factory, once the operation is known, before anything executes. A throw
   * here, or from the context factory, stops the operation before it starts, with the same
   * precedence as an onExecute refusal: 503 SERVER_DRAINING for a mutation once the drain has
   * begun, else 499 once the client has left, else the GqlError (or a masked 500).
   */
  readonly onContext?: (ctx: Ctx, request: Request, operation: Operation) => PromiseOrValue<void>;
  /**
   * Refuses the operation by throwing, or lets it run. Synchronous. The onExecute hooks run in
   * list order until one throws, before anything executes, a subscription's source setup included.
   * A thrown GqlError refuses the operation with that error (status from `gqlError`, else
   * 400). Two outcomes take precedence over the refusal, in this order: a mutation is refused with
   * 503 SERVER_DRAINING once the drain has begun, and a request whose client has left gets 499. A
   * hook cannot run the operation itself: it returns nothing, and a function it returns (an
   * executor, before Gratos 0.10) fails the request.
   */
  readonly onExecute?: (input: ExecuteInput) => undefined | void;
  /**
   * Every payload the execution produces: a single result, the initial result of an incremental
   * response, a subsequent incremental payload, or a subscription event (including the error a
   * failing source ends with). A subsequent payload keeps its errors in `incremental[].errors`,
   * and those of a failed deferred fragment or stream in
   * `completed[].errors` (a payload may have `completed` and no `incremental`): read and rewrite
   * errors with `payloadErrors` and `mapPayloadErrors`. Returns a replacement
   * payload, or nothing (`hasNext` stays the execution's). Synchronous. Payloads that arrive
   * after the client has left are skipped (the request is a 499), a query's single result
   * included. A started mutation is the
   * exception: one that finishes after a disconnect still runs the hooks on its result (its
   * writes happened).
   */
  readonly onResult?: (
    payload: GqlResult,
    ctx: Ctx,
    request: Request,
  ) => GqlResult | undefined | void;
  /**
   * Exactly once per request, on the Response before it goes to the transport (also for streamed
   * responses, whose headers it can still change). Not a "stream finished" hook. Returns a
   * replacement Response (which must keep `res.body`, see above), or nothing.
   */
  readonly onResponse?: (
    response: Response,
    request: Request,
    ctx: Ctx | undefined,
  ) => PromiseOrValue<Response | undefined | void>;
}

/** What the context factory receives besides the Request. */
export interface ContextInput {
  readonly operation: Operation;
  readonly document: Document;
  readonly params: Params;
}

/**
 * Logging used by the core (drain warnings, failing hooks). Defaults to `console`. A method may be
 * async; one that throws or rejects changes no answer, and its entry goes to the console.
 */
export interface Logger {
  readonly warn: (message: string, details?: unknown) => void;
  readonly error: (message: string, details?: unknown) => void;
}

/** Builds the per-request context, after the operation is resolved. */
export type ContextFactory<Ctx> = (request: Request, input: ContextInput) => PromiseOrValue<Ctx>;

/** The options every server takes, with or without a context factory. */
export interface BaseServerOptions {
  /** What the generated `getSchema()` returns. */
  readonly schema: GratosSchema;
  readonly rootValue?: unknown;
  /**
   * Size of the validated-document LRU. Default 1000. It keeps about 64 KiB of memory for each at
   * most, on average: many times an ordinary query, so only very large ones leave room for fewer.
   */
  readonly documentCacheSize?: number;
  /** Maximum tokens per document, comments not counted. Default 10000. */
  readonly maxTokens?: number;
  /**
   * The longest query a client may send as text, in characters. Default 65536 (64 Ki). A longer
   * one is a 400 GraphQL error, `QUERY_TOO_LONG`, before it is parsed. So is one whose fields'
   * names in the answer (aliases included) are longer than that together, once each fragment is
   * written out where it is spread: the answer repeats them for every item of a list. A query
   * that a plugin provides (`trustedDocuments()`, a hash `apq()` knows) is not checked. A positive
   * safe integer, or `Infinity` for no limit; createServer throws a RangeError for anything else.
   */
  readonly maxQueryLength?: number | undefined;
  /**
   * The largest request body the core reads, in bytes. Default 1 MiB (1048576). A larger body gets
   * a 413 transport error (JSON with its status, for every client; onResponse still runs), before
   * onParams, the context factory or any resolver: at once when its Content-Length (plain decimal
   * digits) says so, without reading it, else once the bytes read pass the limit, counted before
   * decoding whatever Content-Length says. It covers every POST body, APQ ones included, and
   * every adapter (for effectRoute it is the only limit: Effect's `MaxBodySize` does not bound
   * the stream the route reads). A positive safe integer (at most `Number.MAX_SAFE_INTEGER`), or
   * `Infinity` for no limit; createServer throws a RangeError for anything else (0, a negative
   * number, a fraction, NaN, a larger number, null). Only `undefined` is the default.
   */
  readonly maxBodyBytes?: number | undefined;
  /**
   * How long a GraphQL-over-SSE stream may send nothing before the core sends a comment line
   * (`:`), in milliseconds, so a proxy that closes idle responses keeps it open. Default 30000.
   * The interval runs while the client is reading: a reader that stops reading is sent nothing.
   * `false` turns it off. A positive integer up to 2147483647 (setTimeout's limit), or `false`;
   * createServer throws a RangeError for anything else. Only `undefined` is the default.
   */
  readonly sseHeartbeatMs?: number | false | undefined;
  readonly logger?: Logger;
}

/** A server with a context factory: every hook sees the context it builds. */
export interface ContextServerOptions<Ctx> extends BaseServerOptions {
  readonly context: ContextFactory<Ctx>;
  readonly plugins?: ReadonlyArray<Plugin<Ctx>>;
}

/** A server without a context factory: the context is `undefined`. */
export interface NoContextServerOptions extends BaseServerOptions {
  readonly context?: undefined;
  readonly plugins?: ReadonlyArray<Plugin<undefined>>;
}

/**
 * The options of `createServer<Ctx>`. The context factory is required when `Ctx` excludes
 * `undefined` (so no plugin is handed an `undefined` it does not expect), optional otherwise; the
 * default server (`Ctx = undefined`) needs none.
 */
export type ServerOptions<Ctx> = undefined extends Ctx
  ? ContextServerOptions<Ctx> | NoContextServerOptions
  : ContextServerOptions<Ctx>;

export interface DrainOptions {
  /**
   * Logs the still-running mutations once this many milliseconds have passed, then again every
   * `warnAfterMs` while the drain is blocked. It only reports: the drain has no deadline.
   */
  readonly warnAfterMs?: number;
}

export interface ServerControl {
  /** The current schema (the one new requests pin). */
  readonly schema: () => GratosSchema;
  /** The current schema generation. */
  readonly generation: () => number;
  /**
   * Starts a new schema generation. In-flight requests finish on the generation they pinned at
   * `handle()` entry; new requests use the new schema and a fresh set of cached documents. After
   * startup, every `onReady` hook checks the schema first: when one throws, nothing changes (the
   * current schema and generation keep serving) and `replaceSchema` rethrows its error. During
   * startup (from an `onServer` hook), the schema is checked once, when startup ends.
   */
  readonly replaceSchema: (schema: GratosSchema) => void;
  /**
   * Stops accepting new mutations (they get a 503 `SERVER_DRAINING`) and resolves once every
   * tracked mutation has settled. There is no deadline.
   */
  readonly drain: (options?: DrainOptions) => Promise<void>;
  /** True once `drain()` has been called. */
  readonly draining: () => boolean;
  /**
   * Ends every subscription, for a shutdown: the server enters a closing state, and from then on
   * - an open subscription stream ends cleanly, without `event: complete` (so its client
   *   subscribes again, to another instance), and its source is stopped;
   * - a subscription whose source setup is still pending has that setup aborted, and gets a 503
   *   `SERVER_SHUTTING_DOWN` at once, without waiting for the setup to settle;
   * - a new subscription gets the same 503 at once, and its source setup never runs.
   *
   * Subscriptions are tracked from the moment their source setup starts. A one-shot SSE answer (a
   * single result or error to an SSE-only client) and every other request are left alone. The
   * signals it aborts have the internal abort kind `shutdown`: the Effect layer records the end
   * as `RequestEnded`, not as a client abort. Calling it again ends the subscriptions tracked
   * since.
   */
  readonly closeStreams: () => void;
  /** True once `closeStreams()` has been called. */
  readonly closingStreams: () => boolean;
}

export interface Server {
  /**
   * Handles one GraphQL-over-HTTP request. The Request object is the key of every per-request
   * state the core and its plugins keep (`signalOf`, `startOf`, `mutationOf`, a plugin's own
   * `WeakMap<Request, …>`), so a Request object must not be passed to `handle()` again, on this
   * server or another, while an earlier call on it is still in flight, including a response body
   * still being streamed. Parallel calls need distinct Request objects. The core reads a POST's
   * body during `handle()`: a used POST can no longer be cloned (`clone()` throws a TypeError), and
   * passed again it gets a 400. To replay a POST, clone it before the first call (or build a new
   * Request with the same payload); reusing a Request with no body to read (a GET) after its
   * response has finished works. An overlapping call is not blocked: the core logs a warning, which
   * detects an overlap only until the earlier `handle()` call has returned (not while its body is
   * still being streamed).
   *
   * On Node, a Request follows the signal it was built with only while the Request itself is
   * reachable. `handle()` holds it until it returns (or until `signalOf(req)` has aborted), and a
   * streamed response's body holds it while the platform sends it. After that, keep the Request
   * itself, not only `signalOf(req)`, to see a later client abort. A `clone()` does not follow its
   * original's signal once a garbage collection has run, even while both are held, and takes no
   * signal of its own: where a call must see the client leave, build a new Request with the
   * client's signal instead of cloning.
   */
  readonly handle: (request: Request) => Promise<Response>;
  readonly control: ServerControl;
}

/** The mutation state of a request, from `mutationOf(req)`. */
export interface MutationState {
  /**
   * Resolves `true` just before the mutation executes, or `false` on every path that never
   * executes it (refused while draining, client gone before the start, a failing context factory…).
   */
  readonly started: Promise<boolean>;
  /**
   * Resolves once the mutation's execution has settled and the result hooks (`onResult`) have
   * seen its result or error, so a continuation (a span end) observes them; at once when it never
   * started. It never waits for the response body. The drain waits for it.
   */
  readonly settled: Promise<void>;
  /**
   * Once a started mutation has settled, the HTTP status of the answer the core built from its
   * result (before onResponse): the response's status, an error result's 4xx or 5xx included,
   * or 500 when building it failed (a result hook threw). `undefined` until then, and for a
   * mutation that never started. A span end on `settled` reads it to tell ok from error.
   */
  readonly status: () => number | undefined;
}
