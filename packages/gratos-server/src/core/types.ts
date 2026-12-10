// The hook contract of the server core (docs/plan.html, M4a "Contract types"). The core has no
// Effect dependency: everything here is plain TypeScript over graphql-js and Web standards.
import type {
  DocumentNode,
  ExecutionArgs,
  ExecutionResult,
  ExperimentalIncrementalExecutionResults,
  GraphQLSchema,
  LegacyExperimentalIncrementalExecutionResults,
  OperationDefinitionNode,
  ValidationRule,
} from "graphql";

import type { IncrementalFormat } from "./http.ts";

/** A value or a Promise of it. */
export type PromiseOrValue<T> = T | Promise<T>;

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

/**
 * The incremental (`@defer`/`@stream`) results an executor can return, in the format it is asked
 * to produce (`ExecuteInput.incrementalFormat`): graphql 17's legacy one
 * (`legacyExecuteIncrementally`), sent as multipart/mixed; deferSpec=20220824, or its own
 * (`experimentalExecuteIncrementally`: `pending`, `incremental` with `id`, `completed`), sent as
 * multipart/mixed; incrementalSpec=v0.2, or converted into Relay's own payloads for a client that
 * negotiated multipart/mixed; incrementalSpec=relay. The core checks the first payload's shape
 * against that format before it sends anything (graphql 17's initial payload always has
 * `pending`, the 2022 one never does), and answers a 500, the result closed unsent, when they
 * differ.
 */
export type IncrementalResults =
  | LegacyExperimentalIncrementalExecutionResults
  | ExperimentalIncrementalExecutionResults;

/** What an executor produces: one result, incremental results, or a subscription's events. */
export type ExecutorResult =
  | ExecutionResult
  | IncrementalResults
  | AsyncGenerator<ExecutionResult, void, void>;

/** Runs the operation the way it would run without the current executor. */
export type NextExecutor = () => PromiseOrValue<ExecutorResult>;

/**
 * Runs the selected operation. `onExecute` hooks return one to claim the operation; the first
 * executor returned (in list order) wins, and the core's default runs when no hook claims it. A
 * subscription is never claimed: it always runs through graphql-js `subscribe()`.
 * The core calls it only once every onExecute hook has run without refusing and the gate (drain,
 * no late start) has passed. `next` runs the operation as it would run without this executor:
 * the next claim in list order, else the default. An executor that only sometimes takes over
 * (jit during warm-up) delegates to it, and keeps its own bookkeeping (counting, compiling) in
 * the executor, so an operation that is refused never touches it. A mutation's result must be
 * a single result: a streamed one is closed unread and the request fails with a 500, since its
 * work would outlive `mutationOf(req).settled` and `drain()`. `signal` is the abort signal of the
 * entry it runs in, for a query (a mutation gets none): the core signal for the executor the core
 * calls, a signal of its own, linked to the calling entry's, for one a `next()` runs. The core
 * aborts that one when a wrapper around the `next()` throws after running it, so an executor
 * that watches it (rather than `args.abortSignal`, the core signal) stops its abandoned work.
 * An executor reports failure through its result or a rejected Promise, never by throwing after
 * it has called `next()`: like a throwing `wrapExecution` wrapper, that breaks the contract and
 * is handled on a best-effort basis only (logged, a 500, the core signal aborted).
 */
export type Executor = (next: NextExecutor, signal?: AbortSignal) => PromiseOrValue<ExecutorResult>;

/** The phases the core reports to `onPhase`. Plugins may report their own (jit reports `jit`). */
export type PhaseName = "parse" | "validate" | "jit" | (string & {});

/** One finished phase, in `performance.now()` milliseconds. */
export interface Phase {
  readonly name: PhaseName;
  readonly start: number;
  readonly end: number;
}

/** A plugin's `wrapExecution`: runs `run` once, synchronously, and returns its result. */
export type ExecutionWrapper = <T>(request: Request, run: () => T) => T;

/** The first argument of `onExecute`. */
export interface ExecuteInput {
  /** The selected operation, resolved by the core after the document cache and before context. */
  readonly operation: OperationDefinitionNode;
  readonly document: DocumentNode;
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
  /**
   * The incremental format the executor produces, from the one the client negotiated (its Accept
   * header): `"deferSpec=20220824"` (graphql 17's `legacyExecuteIncrementally`, the default), or
   * `"incrementalSpec=v0.2"` (`experimentalExecuteIncrementally`), also for a client that
   * negotiated Relay's own payloads (`incrementalSpec=relay`), which the core converts from it.
   * `undefined` when the client accepts no multipart/mixed type (JSON or SSE only): the operation
   * then cannot be sent incrementally, and a result that defers anything gets a 406. An executor
   * that returns incremental results returns them in this format (the built-in ones run the
   * matching graphql function, and the 2022 one when it is `undefined`, so an operation whose
   * @defer does not apply still runs); one in the other format is a 500.
   */
  readonly incrementalFormat: IncrementalFormat | undefined;
  /** Reports a phase to every `onPhase` hook (jit uses it when it compiles). */
  readonly phase: (name: PhaseName, start: number, end: number) => void;
  /**
   * Binds another operation node to the request's execution (the selected one always is): an
   * executor that runs a document of its own (a rewritten or re-parsed one, through its own
   * `execute()`) binds the operation it runs, before running it, so request-local state that
   * recognizes the request's resolvers by `info.operation` (the Effect layer's request scope)
   * covers that execution too.
   */
  readonly bindOperation: (operation: OperationDefinitionNode) => void;
}

/** What `onServer` receives, once, when the server is created. */
export interface ServerInit {
  readonly schema: GraphQLSchema;
  readonly control: ServerControl;
}

/** What `onReady` receives: a schema the server is about to serve, and how it validates. */
export interface ReadySchema {
  readonly schema: GraphQLSchema;
  /**
   * The rules the core validates every document with on that schema: graphql's specified rules,
   * every plugin's `validationRules`, and `NoIncrementalMutationsRule` when the schema declares
   * @defer or @stream.
   */
  readonly validationRules: ReadonlyArray<ValidationRule>;
}

/**
 * A server plugin. Every hook is optional; hook lists are built once at startup, so a hook that
 * no plugin defines costs nothing. `onPhase`, `onExecute` and `onResult` run in the hot loop and
 * must be synchronous; every other hook may return a Promise.
 *
 * Ordering: `apq()` first; plugins that only observe or refuse return nothing from `onExecute`;
 * among executors the first claim wins (`incremental()` before `jit()`); `reportErrors()` before
 * `maskErrors()`, so the report sees the unmasked errors. Refusals do not depend on order: every
 * onExecute hook runs before any executor is called.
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
  /** Turns on `hideSuggestions` for validation and execution (`maskErrors()` sets it). */
  readonly hideSuggestions?: boolean;
  /**
   * Validation rules run with graphql's specified rules on every document the cache does not hold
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
   * A finished phase (parse and validate on a cache miss, jit when it compiles). Synchronous: it
   * returns `undefined` (not `void`), so an async hook, whose rejection nobody would handle, does
   * not typecheck.
   */
  readonly onPhase?: (phase: Phase, request: Request) => undefined;
  /**
   * After the context factory, once the operation is known, before anything executes. A throw
   * here, or from the context factory, stops the operation before it starts, with the same
   * precedence as an onExecute refusal: 503 SERVER_DRAINING for a mutation once the drain has
   * begun, else 499 once the client has left, else the GraphQLError (or a masked 500).
   */
  readonly onContext?: (
    ctx: Ctx,
    request: Request,
    operation: OperationDefinitionNode,
  ) => PromiseOrValue<void>;
  /**
   * Claims the operation by returning an executor, or returns nothing. Synchronous. Every
   * onExecute hook runs, in list order, before anything executes; the first executor returned is
   * called (see `Executor`). Subscriptions are the exception: they always run through graphql-js
   * `subscribe()`, so an executor returned for one is never called (the hook still runs, and its
   * refusal still refuses). A thrown GraphQLError refuses the operation with that error (status
   * from `gqlError`, else 400), whatever executors earlier hooks returned: no executor runs. Two
   * outcomes take precedence over the refusal, in this order: a mutation is refused with 503
   * SERVER_DRAINING once the drain has begun, and a request whose client has left gets 499.
   * Because a later hook may still refuse, a hook keeps work that should happen only for an
   * operation that runs inside the executor it returns.
   */
  readonly onExecute?: (input: ExecuteInput, args: ExecutionArgs) => Executor | undefined | void;
  /**
   * Every payload an executor produces: a single result, the initial result of an incremental
   * response, a subsequent incremental payload, or a subscription event (including the error a
   * failing source ends with). A subsequent payload keeps its errors in `incremental[].errors`,
   * and, in the incrementalSpec=v0.2 format, those of a failed deferred fragment or stream in
   * `completed[].errors` (a payload may have `completed` and no `incremental`): read and rewrite
   * errors with `payloadErrors` and `mapPayloadErrors`. Returns a replacement
   * payload, or nothing (`hasNext` stays the executor's). Synchronous. Payloads that arrive
   * after the client has left are skipped (the request is a 499), a query's single result
   * included, even from an executor that ignores the abort signal. A started mutation is the
   * exception: one that finishes after a disconnect still runs the hooks on its result (its
   * writes happened).
   */
  readonly onResult?: (
    payload: ExecutionResult,
    ctx: Ctx,
    request: Request,
  ) => ExecutionResult | undefined | void;
  /**
   * Wraps each synchronous entry into the operation's execution: the executor call (a query's or
   * mutation's root fields, a subscription's source setup), each call into a subscription's source
   * (its iterator, each pull, its `return()` or `throw()`), each subscription event's execution,
   * each pull of an incremental response's subsequent payloads (graphql-js runs deferred work
   * from there) and their close (which closes the @stream sources still open), the core's own
   * aborts of the core signal (`signalOf(req)`: the client leaving, a stopped stream, an unsent
   * result; graphql-js closes the @stream sources from its listener on that signal), and a custom
   * executor's call to `next()` made outside the executor call (from an event emitter's callback,
   * say). An entry made while the wrappers are already running (a
   * `next()` called from the executor call) enters them again, nested: the code making it may
   * run in another async context by then (a listener an `EventEmitterAsyncResource` calls in the
   * context it was created in), so a wrapper must be reentrant, and may run `run` directly when
   * its own state is in effect already. It calls `run` once, synchronously, and returns what it
   * returns, and it must not throw. A wrapper (or an executor) that throws breaks this contract,
   * and the core handles it on a best-effort basis only: the error is logged, the request fails
   * with a 500, the core signal is aborted, and the work it can see is waited for as described
   * below; work started in the instant before the throw (a resolver, a source iterator, a
   * subscription event's execution) is not guaranteed to be stopped, closed or tracked.
   * A wrapper that throws after calling `run` around an executor (the executor call, a
   * `next()`) leaves that execution running, with nobody to read its result. The core keeps every
   * such execution until it settles (a stream it gives is then closed) and stops a query's or
   * subscription's: the one a `next()` started at once, on that entry's own signal (each `next()`
   * runs with a signal linked to the one of the entry that called its executor, also when it is
   * called later), the executor call's with the core signal, as the request fails. A failed
   * request answers, and a started mutation's completion (`mutationOf(req).settled`, the drain)
   * is published, only once none is left, work one of them starts meanwhile included, and every
   * `next()` execution still running then, also one whose own wrapper succeeded (the claim that
   * called it may be the abandoned one); a mutation's is never stopped. A plugin
   * carries request-local state into the resolvers this way, which keep receiving the
   * application's own context value: the Effect layer enters an `AsyncLocalStorage`, whose store
   * the async continuations of that work inherit. Wrappers nest in list order (the first is the
   * outermost). Synchronous, and in the hot loop.
   */
  readonly wrapExecution?: ExecutionWrapper;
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
  readonly operation: OperationDefinitionNode;
  readonly document: DocumentNode;
  readonly params: Params;
}

/** Logging used by the core (drain warnings, failing hooks). Defaults to `console`. */
export interface Logger {
  readonly warn: (message: string, details?: unknown) => void;
  readonly error: (message: string, details?: unknown) => void;
}

/** Builds the per-request context, after the operation is resolved. */
export type ContextFactory<Ctx> = (request: Request, input: ContextInput) => PromiseOrValue<Ctx>;

/** The options every server takes, with or without a context factory. */
export interface BaseServerOptions {
  readonly schema: GraphQLSchema;
  readonly rootValue?: unknown;
  /** Size of the validated-document LRU. Default 1000. */
  readonly documentCacheSize?: number;
  /** Maximum lexical tokens per document (graphql's `maxLexicalTokens`). Default 10000. */
  readonly maxTokens?: number;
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
  readonly schema: () => GraphQLSchema;
  /** The current schema generation. */
  readonly generation: () => number;
  /**
   * Starts a new schema generation. In-flight requests finish on the generation they pinned at
   * `handle()` entry; new requests use the new schema and a fresh set of cached documents. After
   * startup, every `onReady` hook checks the schema first: when one throws, nothing changes (the
   * current schema and generation keep serving) and `replaceSchema` rethrows its error. During
   * startup (from an `onServer` hook), the schema is checked once, when startup ends.
   */
  readonly replaceSchema: (schema: GraphQLSchema) => void;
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
   * Resolves `true` just before the executor is called, or `false` on every path that never
   * calls it (refused while draining, client gone before the start, a failing context factory…).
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
