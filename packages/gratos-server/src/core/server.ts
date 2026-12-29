// The server core (docs/plan.html M4a): `createServer({ schema, context, plugins })` returns a
// Web-standard `handle(Request): Promise<Response>` that runs five phases (read, document cache,
// context, execute, encode) around the plugin hooks, plus `control` (replaceSchema, drain). The
// encode phase sends a single result as JSON, incremental results as multipart/mixed in the
// negotiated format (M4b, D2) and subscription events as GraphQL-over-SSE (M4b).
import { abortAs, forwardAbort, isLinked, onCoreAbort } from "./abortReason.ts";
import { DocumentCache, operationEntry } from "./documents.ts";
import type { DocumentEntry } from "./documents.ts";
import { contextHooksOf } from "./contextHooks.ts";
import { asResultError, serverDraining, serverShuttingDown } from "./errors.ts";
import {
  APPLICATION_JSON,
  GRAPHQL_RESPONSE_JSON,
  INCREMENTAL_SPEC_V02,
  isJsonContentType,
  jsonResponse,
  MULTIPART_MIXED,
  negotiate,
  readParams,
  RELAY_PAYLOADS,
  statusOf,
  TEXT_EVENT_STREAM,
} from "./http.ts";
import type { Accepted, MediaType } from "./http.ts";
import { mapPayloadErrors } from "./payload.ts";
import {
  beginHandling,
  endHandling,
  endStream,
  recordAnswer,
  registerMutation,
  registerRequest,
} from "./requestState.ts";
import type { MutationTracker } from "./requestState.ts";
import { multipartResponse, sseResponse } from "./stream.ts";
import type { PayloadSource, StreamOptions, StreamPayload } from "./stream.ts";
import type {
  BaseServerOptions,
  ContextFactory,
  ContextInput,
  DrainOptions,
  ExecuteInput,
  Logger,
  Params,
  Phase,
  PhaseName,
  Plugin,
  ReadySchema,
  Server,
  ServerControl,
  ServerOptions,
} from "./types.ts";
import {
  makeValidate,
  parseCountedDocument,
  parseDocument,
  selectOperation,
} from "../engine/documents.ts";
import type { CountedDocument } from "../engine/documents.ts";
import { fieldNamesLength } from "../engine/expanded.ts";
import {
  errorResult,
  GqlError,
  hookError,
  isGqlError,
  sentError,
  unexpectedError,
} from "../engine/errors.ts";
import { executeOperation } from "../engine/execute.ts";
import { unlabelledErrors } from "../engine/incremental.ts";
import type { Operation } from "../engine/graphql.ts";
import type { Execution } from "../engine/info.ts";
import { isPromiseLike } from "../engine/promise.ts";
import type { PromiseOrValue } from "../engine/promise.ts";
import type {
  Executed,
  GqlResult,
  GqlResultError,
  IncrementalResults,
  SubscriptionEvents,
} from "../engine/result.ts";
import { buildEngineSchema } from "../engine/schema.ts";
import type { EngineSchema } from "../engine/schema.ts";

const DEFAULT_DOCUMENT_CACHE_SIZE = 1000;
const DEFAULT_MAX_TOKENS = 10_000;
/** 1 MiB. */
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/** 64 Ki characters. */
const DEFAULT_MAX_QUERY_LENGTH = 64 * 1024;

/**
 * `maxBodyBytes` or `maxQueryLength`, checked: a positive safe integer, or Infinity (no limit).
 * Only `undefined` means the default, so a JavaScript caller's `null` is refused, not silently
 * replaced. A finite limit stays at or below `Number.MAX_SAFE_INTEGER`, so comparing it with a
 * declared Content-Length as a Number is exact: a larger length can only round to a value that is
 * still larger than the limit.
 */
const limitOf = (
  name: "maxBodyBytes" | "maxQueryLength",
  value: number | undefined,
  fallback: number,
): number => {
  const limit = value === undefined ? fallback : value;
  if (limit !== Number.POSITIVE_INFINITY && !(Number.isSafeInteger(limit) && limit > 0)) {
    throw new RangeError(
      `gratos-server: ${name} must be a positive safe integer or Infinity, got ${String(limit)}.`,
    );
  }
  return limit;
};

/** The refusal of a query over `maxQueryLength`: a 400 whatever JSON type the client accepts. */
const tooLong = (message: string): GqlResult =>
  errorResult([new GqlError(message, { extensions: { code: "QUERY_TOO_LONG" } })]);

/** 30 seconds. */
const DEFAULT_SSE_HEARTBEAT_MS = 30_000;
/** setTimeout's largest delay: a longer one fires at once. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * `sseHeartbeatMs`, checked: a positive integer up to setTimeout's limit, or `false` (no
 * heartbeat, `undefined` here). Only `undefined` means the default, so a JavaScript caller's
 * `null` or `0` is refused, not silently read as "off".
 */
const sseHeartbeatMsOf = (value: number | false | undefined): number | undefined => {
  if (value === false) {
    return undefined;
  }
  const interval = value === undefined ? DEFAULT_SSE_HEARTBEAT_MS : value;
  if (!(Number.isInteger(interval) && interval > 0 && interval <= MAX_TIMER_MS)) {
    throw new RangeError(
      `gratos-server: sseHeartbeatMs must be a positive integer up to ${MAX_TIMER_MS}, or false, got ${String(interval)}.`,
    );
  }
  return interval;
};

/** What a request that waited for a failed startup throws: its 500 is not logged again. */
const STARTUP_FAILED = new Error("gratos-server: the startup failed.");

/** The status of the response sent when the client has gone (it never reads it). */
export const CLIENT_CLOSED_REQUEST = 499;

/** Awaits a hook's result only when it is a Promise, so synchronous hooks cost no microtask. */
const settle = async <T>(value: PromiseOrValue<T>): Promise<T> =>
  isPromiseLike(value) ? await value : value;

/** Throws for a plugin of Gratos 0.9 whose `wrapExecution` would no longer run. */
const assertCurrentPlugin = (plugin: Plugin<never>): void => {
  if ("wrapExecution" in plugin && plugin.wrapExecution !== undefined) {
    throw new TypeError(
      `gratos-server: the plugin ${plugin.name ?? "(without a name)"} has a wrapExecution hook, which no longer exists. Put the request's state on the context value.`,
    );
  }
};

/**
 * What `onExecute` gets where Gratos 0.9 gave it graphql-js' arguments: reading one throws. A check
 * on the context there, in JavaScript or a plugin built before, would let every request through.
 */
const REMOVED_ARGS = Object.defineProperties(
  {},
  Object.fromEntries(
    [
      "schema",
      "document",
      "rootValue",
      "contextValue",
      "variableValues",
      "operationName",
      "hideSuggestions",
      "abortSignal",
    ].map((name) => [
      name,
      {
        enumerable: true,
        get: () => {
          throw new TypeError(
            `gratos-server: onExecute has no second argument any more, and read its ${name}. The first one has the schema and the variables; the context is onContext's.`,
          );
        },
      },
    ]),
  ),
);

/** A hook with its plugin, so it is called with the plugin as `this`-free closure. */
const hooksOf = <Ctx, K extends keyof Plugin<Ctx>>(
  plugins: ReadonlyArray<Plugin<Ctx>>,
  key: K,
): ReadonlyArray<NonNullable<Plugin<Ctx>[K]>> => {
  const hooks: Array<NonNullable<Plugin<Ctx>[K]>> = [];
  for (const plugin of plugins) {
    const hook = plugin[key];
    if (hook !== undefined && hook !== null) {
      hooks.push(hook);
    }
  }
  return hooks;
};

const unexpected = (error: unknown): GqlResultError =>
  unexpectedError("Unexpected error.", error, { http: { status: 500 } });

/** A payload that may announce the work to come. */
type Announcing = IncrementalResults["initialResult"];

/**
 * A result hook's `replacement` of `given`, keeping its `pending` when `given` has it and
 * the replacement leaves it out: `pending` only announces the work to come (ids, paths, labels),
 * so a hook that rebuilds the initial payload from its data, errors and extensions never makes
 * the response refer to ids it never announced. Every other member is the hook's: one that leaves
 * out `incremental` or `completed` (to redact them, say) sends the payload without them. It is a
 * copy, which reads each member once: a getter may answer only once.
 */
const keepingPending = (given: Announcing, replacement: Announcing): Announcing => {
  const copy = { ...replacement };
  return copy.pending === undefined && given.pending !== undefined
    ? { ...copy, pending: given.pending }
    : copy;
};

/** A rejected pull (a failed subscription source) as the GraphQL error the client gets. */
const sourceFailure = (error: unknown): GqlResultError =>
  isGqlError(error)
    ? error
    : error instanceof Error
      ? unexpectedError(error.message, error)
      : unexpected(error);

/** A subscription's events as stream payloads. */
const subscriptionSource = ({ events }: SubscriptionEvents): PayloadSource => ({
  next: async () => {
    const pulled = await events.next();
    return pulled.done === true
      ? pulled
      : { done: false, value: { result: pulled.value, hasNext: true } };
  },
  return: events.return,
});

/** The subsequent payloads of an incremental result as stream payloads. */
const incrementalSource = (results: IncrementalResults["subsequentResults"]): PayloadSource => ({
  next: async () => {
    const pulled = await results.next();
    return pulled.done === true
      ? pulled
      : { done: false, value: { result: pulled.value, hasNext: pulled.value.hasNext } };
  },
  return: results.return,
});

/** What a subscription's pending source setup settles with once `closeStreams()` is called. */
const SHUTDOWN: unique symbol = Symbol("shutdown");

/**
 * A subscription `closeStreams()` ends: tracked from the moment its source setup starts until its
 * response no longer needs it (an SSE stream released, or any other answer sent).
 */
interface TrackedSubscription {
  /** Ends it: settles `closed`, then aborts the core signal with the kind `shutdown`. */
  readonly close: () => void;
  /** Settles with SHUTDOWN once `close` was called (raced against a pending setup). */
  readonly closed: Promise<typeof SHUTDOWN>;
  /** Whether `close` was called. */
  shut: boolean;
  /** Whether an SSE stream owns it: the stream stops tracking it when it releases its source. */
  streaming: boolean;
  /** Stops tracking it (idempotent). */
  readonly untrack: () => void;
}

interface TrackedMutation {
  readonly name: string;
  readonly start: number;
  readonly done: Promise<void>;
}

const noop = (_status: number): void => {};

const DEFAULT_ACCEPTED: Accepted = {
  json: GRAPHQL_RESPONSE_JSON,
  multipart: undefined,
  eventStream: false,
};

/**
 * A controller that aborts when `incoming` (the Request's signal: the client left) does, with
 * `incoming`'s own reason.
 */
const linkedController = (incoming: AbortSignal): AbortController => {
  const controller = new AbortController();
  if (incoming.aborted) {
    forwardAbort(controller, incoming);
    return controller;
  }
  const onAbort = (): void => {
    if (isLinked(controller)) {
      forwardAbort(controller, incoming);
    }
  };
  // Linked before the listener is added, so an abort that fires while it is being added is followed.
  onCoreAbort(controller, () => {
    incoming.removeEventListener("abort", onAbort);
  });
  incoming.addEventListener("abort", onAbort, { once: true });
  return controller;
};

/** What the execution gave: its result (maybe a Promise), or what it threw. */
type Outcome =
  | { readonly ok: true; readonly result: PromiseOrValue<Executed> }
  | { readonly ok: false; readonly error: unknown };

/** An execution that went past the gate (or failed before it), with its completion. */
interface Dispatched {
  readonly _tag: "dispatched";
  readonly outcome: Outcome;
  /** Whether a mutation's execution started (false when it failed before dispatch). */
  readonly mutationStarted: boolean;
  /**
   * Publishes a mutation's completion, with the status of the answer built from its result; a
   * no-op for other operations.
   */
  readonly finish: (status: number) => void;
}

/** An early answer: a Response to send as is. */
interface Answer {
  readonly _tag: "answer";
  readonly response: Response;
}

const answer = (response: Response): Answer => ({ _tag: "answer", response });

/** The context of a server without a context factory. */
const noContext = (): undefined => undefined;

/**
 * Creates a server. Without a context factory the context is `undefined`; the types require one
 * when `Ctx` excludes `undefined` (see `ServerOptions`).
 */
export const createServer = <Ctx = undefined>(options: ServerOptions<Ctx>): Server =>
  options.context === undefined
    ? serve<undefined>(options, noContext, options.plugins ?? [])
    : serve<Ctx>(options, options.context, options.plugins ?? []);

const serve = <Ctx>(
  options: BaseServerOptions,
  contextFactory: ContextFactory<Ctx>,
  plugins: ReadonlyArray<Plugin<Ctx>>,
): Server => {
  plugins.forEach(assertCurrentPlugin);
  let schema = options.schema;
  /** What `schema` executes and validates with. */
  let engineSchema = buildEngineSchema(schema);
  const maxBodyBytes = limitOf("maxBodyBytes", options.maxBodyBytes, DEFAULT_MAX_BODY_BYTES);
  const maxQueryLength = limitOf(
    "maxQueryLength",
    options.maxQueryLength,
    DEFAULT_MAX_QUERY_LENGTH,
  );
  const sseHeartbeatMs = sseHeartbeatMsOf(options.sseHeartbeatMs);
  let generation = 0;
  const cache = new DocumentCache(options.documentCacheSize ?? DEFAULT_DOCUMENT_CACHE_SIZE);
  /** Each selected operation's errors for the @defer and @stream without a label (R1). */
  const unlabelledOf = new WeakMap<object, ReadonlyArray<GqlResultError>>();
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const logger: Logger = options.logger ?? console;
  const rules = plugins.flatMap((plugin) => plugin.validationRules ?? []);
  const validate = makeValidate(rules);

  // Hook lists are built once: a hook that no plugin defines costs nothing per request.
  const onServer = hooksOf(plugins, "onServer");
  const onReady = hooksOf(plugins, "onReady");
  const onRequest = hooksOf(plugins, "onRequest");
  const onParams = hooksOf(plugins, "onParams");
  const onPhase = hooksOf(plugins, "onPhase");
  const onContext = contextHooksOf(plugins);
  const onExecute = hooksOf(plugins, "onExecute");
  const onResult = hooksOf(plugins, "onResult");
  const onResponse = hooksOf(plugins, "onResponse");

  const tracked = new Set<TrackedMutation>();
  let draining = false;

  const drain = async (drainOptions: DrainOptions = {}): Promise<void> => {
    draining = true;
    const { warnAfterMs } = drainOptions;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (warnAfterMs !== undefined && tracked.size > 0) {
      const tick = (): void => {
        const now = performance.now();
        logger.warn(
          `gratos-server: drain is waiting for ${tracked.size} mutation(s) to finish.`,
          [...tracked].map(({ name, start }) => ({
            operation: name,
            runningMs: Math.round(now - start),
          })),
        );
        timer = setTimeout(tick, warnAfterMs);
      };
      timer = setTimeout(tick, warnAfterMs);
    }
    try {
      while (tracked.size > 0) {
        await Promise.allSettled([...tracked].map(({ done }) => done));
      }
    } finally {
      clearTimeout(timer);
    }
    // Continuations registered on `mutationOf(req).settled` (such as a span end) run first.
    await Promise.resolve();
  };

  /** Runs every onReady hook on `checked`, in list order; the first throw refuses it. */
  const checkReady = (checked: EngineSchema): void => {
    if (onReady.length === 0) {
      return;
    }
    const ready: ReadySchema = {
      schema: checked.schema,
      validate: (query) => {
        try {
          return validate(checked, parseDocument(query, maxTokens));
        } catch (error) {
          return [asResultError(error, "Syntax error.")];
        }
      },
    };
    for (const hook of onReady) {
      hook(ready);
    }
  };

  /**
   * True until startup has run onReady (or failed): a replaceSchema made meanwhile (an onServer
   * hook's) is checked once, with the schema startup leaves, inside the startup barrier.
   */
  let starting = true;

  /** The subscriptions closeStreams() ends (see TrackedSubscription). */
  const subscriptions = new Set<TrackedSubscription>();
  let closingStreams = false;

  const control: ServerControl = {
    schema: () => schema,
    generation: () => generation,
    replaceSchema: (next) => {
      const nextEngineSchema = buildEngineSchema(next);
      // A refusal throws before anything changes: the current schema and generation keep serving.
      if (!starting) {
        checkReady(nextEngineSchema);
      }
      schema = next;
      engineSchema = nextEngineSchema;
      generation += 1;
      cache.clear();
    },
    drain,
    draining: () => draining,
    closeStreams: () => {
      closingStreams = true;
      // close() removes each one from the set as it goes (a Set's iteration allows it).
      for (const subscription of subscriptions) {
        subscription.close();
      }
    },
    closingStreams: () => closingStreams,
  };

  // onServer hooks run in order. Synchronous ones run (and throw) inside createServer; once one
  // returns a Promise, the rest run after it and requests wait for them. Then every onReady hook
  // checks the schema startup leaves, still inside the barrier: synchronously, a refusal throws
  // from createServer; after an async hook, it fails the startup as a failing hook does. `ready`
  // is the startup barrier: it is cleared once startup succeeds, so later requests keep the
  // schema they pinned at handle() entry. A failed startup keeps it, and every request gets a
  // 500 (its error is logged once, here).
  let ready: Promise<void> | undefined;
  for (const [index, hook] of onServer.entries()) {
    const returned = hook({ schema, control });
    if (isPromiseLike(returned)) {
      const rest = onServer.slice(index + 1);
      ready = (async () => {
        try {
          await returned;
          for (const next of rest) {
            await settle(next({ schema, control }));
          }
          checkReady(engineSchema);
        } finally {
          starting = false;
        }
        ready = undefined;
      })();
      // A failed startup answers every request with a 500 (handle awaits `ready`).
      ready.catch((error: unknown) => {
        logger.error("gratos-server: the startup failed.", error);
      });
      break;
    }
  }
  if (ready === undefined) {
    try {
      checkReady(engineSchema);
    } finally {
      starting = false;
    }
  }

  const reportPhase = (request: Request, name: PhaseName, start: number, end: number): void => {
    if (onPhase.length === 0) {
      return;
    }
    const phase: Phase = { name, start, end };
    for (const hook of onPhase) {
      hook(phase, request);
    }
  };

  /** Everything one request carries between phases. */
  interface Run {
    readonly request: Request;
    /**
     * The controller of the core signal (`signalOf(req)`), which the response's body also aborts
     * when the client leaves. Once closeUnsent has aborted it to stop an execution whose result
     * is not sent, it is replaced by one for the answer alone (see closeUnsent).
     */
    controller: AbortController;
    /** The schema generation this request pinned; it finishes on it whatever replaceSchema does. */
    schema: EngineSchema;
    generation: number;
    /** The JSON type single results and request errors use. */
    mediaType: MediaType;
    /** The query as the client sent it: the text maxQueryLength bounds. */
    sentQuery: string | undefined;
    /** What the client accepts (the streamed types too). */
    accepted: Accepted;
    /**
     * The client accepts text/event-stream and no JSON type: GraphQL request errors go out as
     * GraphQL-over-SSE events (see `respond`); transport failures stay JSON (`transportError`).
     */
    errorsAsEvents: boolean;
    ctx: Ctx | undefined;
    mutation: MutationTracker | undefined;
    /** A subscription past the gate, which closeStreams() ends (see TrackedSubscription). */
    subscription: TrackedSubscription | undefined;
  }

  /**
   * A single result, or a GraphQL request error (a syntax, validation, unknown-operation or
   * variable error, a refusal, the drain), as JSON with its status. A client that accepts
   * text/event-stream and no JSON type gets it as GraphQL-over-SSE instead: one `next` event with
   * the result, then `complete`, always with a 200. graphql-sse's protocol (distinct connections
   * mode) has errors found before execution reported through an accepted SSE connection, since a
   * client reading an event stream cannot read a JSON body, and a 4xx makes it fail the
   * connection without the errors.
   */
  const respond = (run: Run, given: GqlResult, status?: number): Response => {
    const result = mapPayloadErrors(given, sentError);
    const answered = status ?? statusOf(result, run.mediaType);
    // The status a JSON client would get, also for an SSE-only one's 200 (answerStatusOf).
    recordAnswer(run.request, answered);
    if (run.errorsAsEvents) {
      return sseResponse({
        first: { result, hasNext: false },
        rest: undefined,
        process: (payload) => payload,
        failure: sourceFailure,
        controller: run.controller,
        clientSignal: run.request.signal,
        logger,
        onEnd: () => {
          endStream(run.request);
        },
        heartbeatMs: sseHeartbeatMs,
      });
    }
    return jsonResponse(result, answered, run.mediaType, () => {
      abortAs(run.controller, "client");
    });
  };

  /** Waits for the cleanup of a streamed result; one that fails is logged. */
  const cleanedUp = async (cleanup: Promise<unknown> | undefined): Promise<void> => {
    try {
      await cleanup;
    } catch (error) {
      logger.error("gratos-server: closing a streamed result failed.", error);
    }
  };

  /** Closes a streamed result; a cleanup that fails never changes the answer. */
  const closeStreamed = (result: Executed): Promise<void> => {
    if ("events" in result) {
      return cleanedUp(result.events.return());
    }
    return cleanedUp("initialResult" in result ? result.subsequentResults.return() : undefined);
  };

  /**
   * Closes a streamed result that is not sent (a refusal, a client that left, a failing result
   * hook). The core signal aborts first (the engine closes @stream sources from its listener on it),
   * so a cleanup that waits on it, or on a pending pull, ends. The answer that follows (a 406, a
   * failing hook's 500) gets a controller of its own, aborted only when the client leaves: the core
   * signal no longer says whether it is there. It never waits for the cleanup, which may take for
   * ever.
   */
  const closeUnsent = (run: Run, result: Executed): void => {
    abortAs(run.controller, "unsent");
    run.controller = linkedController(run.request.signal);
    // Only a logger that throws can make it reject.
    closeStreamed(result).catch(() => undefined);
  };

  /** Whether the request is a mutation (not started yet) and the drain has begun. */
  const drainRefuses = (run: Run): boolean => run.mutation !== undefined && draining;

  /**
   * The answer for an operation stopped before it started (a context or onExecute refusal, or a
   * context failure), with one precedence: the drain (503 SERVER_DRAINING for an unstarted
   * mutation), then a disconnect (499, a cancellation: nothing to send), then the refusal itself,
   * or a masked 500 for an error that is not a GqlError.
   */
  const notStarted = (run: Run, error: unknown): Response => {
    if (drainRefuses(run)) {
      return respond(run, errorResult([serverDraining()]));
    }
    if (run.controller.signal.aborted) {
      return new Response(null, { status: CLIENT_CLOSED_REQUEST });
    }
    return respond(run, errorResult([isGqlError(error) ? error : unexpected(error)]));
  };

  /**
   * The 503 of a subscription refused or ended by closeStreams(): JSON with its status for every
   * client, an SSE-only one included (as a transport error is), so the client fails the
   * connection and subscribes again, never taking it for a stream that completed.
   */
  const shuttingDown = (run: Run): Response =>
    jsonResponse(errorResult([serverShuttingDown()]), 503, run.mediaType, () => {
      abortAs(run.controller, "client");
    });

  /** Tracks `run`'s subscription from here, its source setup's start (see TrackedSubscription). */
  const trackSubscription = (run: Run): TrackedSubscription => {
    const closed = Promise.withResolvers<typeof SHUTDOWN>();
    const subscription: TrackedSubscription = {
      close: () => {
        if (subscription.shut) {
          return;
        }
        subscription.shut = true;
        subscriptions.delete(subscription);
        // Settled first, so a setup raced against it loses even when the abort rejects it.
        closed.resolve(SHUTDOWN);
        abortAs(run.controller, "shutdown");
      },
      closed: closed.promise,
      shut: false,
      streaming: false,
      untrack: () => {
        subscriptions.delete(subscription);
      },
    };
    subscriptions.add(subscription);
    return subscription;
  };

  /**
   * A failure of the HTTP exchange itself, not of the GraphQL request: an unsupported Accept or
   * Content-Type, a body over `maxBodyBytes` (413), a body that is not a GraphQL-over-HTTP
   * request, or a streamed response the client does not accept. It is JSON with its status (the
   * M4a HTTP matrix) for every client, an SSE-only one included: only GraphQL request errors go
   * out as GraphQL-over-SSE events.
   */
  const transportError = (run: Run, message: string, status: number): Response =>
    jsonResponse(errorResult([new GqlError(message)]), status, run.mediaType, () => {
      abortAs(run.controller, "client");
    });

  /** read: method, Accept, Content-Type, body, onParams, the "no query" check. */
  const read = async (run: Run): Promise<Answer | Params> => {
    const { request } = run;
    if (request.method !== "POST") {
      return answer(new Response(null, { status: 405, headers: { allow: "POST" } }));
    }
    const accepted = negotiate(request.headers.get("accept"));
    if (accepted === undefined) {
      run.mediaType = APPLICATION_JSON;
      return answer(
        transportError(
          run,
          `Accept must allow ${GRAPHQL_RESPONSE_JSON}, ${APPLICATION_JSON}, ${MULTIPART_MIXED} or ${TEXT_EVENT_STREAM}.`,
          406,
        ),
      );
    }
    run.accepted = accepted;
    // A client that accepts no JSON type gets GraphQL request errors as GraphQL-over-SSE when it
    // accepts text/event-stream, else (multipart/mixed only) as JSON, the default. Transport
    // failures (below: 415, 413 and 400 for the body) are JSON for every client.
    run.mediaType = accepted.json ?? GRAPHQL_RESPONSE_JSON;
    run.errorsAsEvents = accepted.json === undefined && accepted.eventStream;
    if (!isJsonContentType(request.headers.get("content-type"))) {
      return answer(transportError(run, `Content-Type must be ${APPLICATION_JSON}.`, 415));
    }
    const read = await readParams(request, maxBodyBytes);
    if (read._tag === "tooLarge") {
      return answer(
        transportError(run, `The request body is larger than ${maxBodyBytes} bytes.`, 413),
      );
    }
    if (read._tag === "bad") {
      return answer(transportError(run, read.message, 400));
    }
    let params = read.params;
    run.sentQuery = params.query;
    if (params.query !== undefined && params.query.length > maxQueryLength) {
      return answer(
        respond(
          run,
          tooLong(
            `The query is ${params.query.length} characters long; the limit is ${maxQueryLength}.`,
          ),
          400,
        ),
      );
    }
    for (const hook of onParams) {
      try {
        params = (await settle(hook(params, request))) ?? params;
      } catch (error) {
        const refusal = asResultError(
          error,
          error instanceof Error ? error.message : "Invalid request.",
        );
        // Always a 400 (the plan's contract), whatever status the error carries; its extensions
        // stay in the payload.
        return answer(respond(run, errorResult([refusal]), 400));
      }
    }
    if (params.query === undefined || params.query === "") {
      return answer(transportError(run, "Must provide a query string.", 400));
    }
    return params;
  };

  /** doc cache: a validated document, parsed and validated on a miss only. */
  const documentOf = (run: Run, query: string): Answer | DocumentEntry => {
    const cached = cache.get(run.generation, query);
    if (cached !== undefined) {
      return cached;
    }
    let parsed: CountedDocument;
    const parseStart = performance.now();
    try {
      parsed = parseCountedDocument(query, maxTokens);
    } catch (error) {
      reportPhase(run.request, "parse", parseStart, performance.now());
      return answer(respond(run, errorResult([asResultError(error, "Syntax error.")])));
    }
    const validateStart = performance.now();
    reportPhase(run.request, "parse", parseStart, validateStart);
    const { document } = parsed;
    if (query === run.sentQuery && maxQueryLength !== Infinity) {
      const length = fieldNamesLength(document);
      if (length > maxQueryLength) {
        return answer(
          respond(
            run,
            tooLong(
              `The names of the query's fields, with its fragments written out, are ${length} characters long; the limit is ${maxQueryLength}.`,
            ),
            400,
          ),
        );
      }
    }
    const errors = validate(run.schema, document);
    reportPhase(run.request, "validate", validateStart, performance.now());
    if (errors.length > 0) {
      return answer(respond(run, errorResult(errors)));
    }
    return cache.set(run.generation, query, parsed);
  };

  /** context: the factory, then onContext. A failure answers the request. */
  const contextOf = async (
    run: Run,
    input: ContextInput,
    execution: Execution,
  ): Promise<Answer | { readonly _tag: "context"; readonly ctx: Ctx }> => {
    try {
      const produced = contextFactory(run.request, input);
      const ctx = isPromiseLike(produced) ? await produced : produced;
      run.ctx = ctx;
      for (const hook of onContext) {
        await settle(hook(ctx, run.request, input.operation, execution));
      }
      return { _tag: "context", ctx };
    } catch (error) {
      if (!isGqlError(error)) {
        logger.error("gratos-server: the context phase failed.", error);
      }
      return answer(notStarted(run, error));
    }
  };

  /**
   * The gate and the execution, in one synchronous step: every onExecute hook runs (so a refusal
   * anywhere in the list refuses), the drain gate and the no-late-start check run, the mutation is
   * published as started and registered in the tracked set, and the operation is executed. Every
   * mutation is therefore either tracked or never started. The caller publishes its completion
   * (`finish`) once the result hooks have run.
   */
  const startExecution = (
    run: Run,
    input: ExecuteInput,
    execute: () => PromiseOrValue<Executed>,
  ): Answer | Dispatched => {
    try {
      for (const hook of onExecute) {
        const called: (input: ExecuteInput, removed: object) => void = hook;
        const returned: unknown = called(input, REMOVED_ARGS);
        if (typeof returned === "function") {
          // An executor, which Gratos 0.9 called instead of the operation (to deny it, say).
          throw new TypeError(
            "onExecute returned a function: it can only refuse an operation, by throwing.",
          );
        }
      }
    } catch (error) {
      // A refusal, or an unstarted mutation once the drain has begun, answers here (notStarted's
      // precedence: drain, disconnect, refusal).
      if (isGqlError(error) || drainRefuses(run)) {
        return answer(notStarted(run, error));
      }
      // Any other throw is a failure of the request, before anything started: encode reports it,
      // or cancels it once the client has left.
      return {
        _tag: "dispatched",
        outcome: { ok: false, error },
        mutationStarted: false,
        finish: noop,
      };
    }
    const { mutation } = run;
    if (mutation !== undefined && draining) {
      return answer(respond(run, errorResult([serverDraining()])));
    }
    if (run.controller.signal.aborted) {
      return answer(new Response(null, { status: CLIENT_CLOSED_REQUEST }));
    }
    if (input.operation.operation === "subscription") {
      // closeStreams() called during the context phase: the source setup never runs. Otherwise
      // the subscription is tracked from here, right before its setup starts.
      if (closingStreams) {
        return answer(shuttingDown(run));
      }
      run.subscription = trackSubscription(run);
    }
    let finish: (status: number) => void = noop;
    if (mutation !== undefined) {
      const { promise: done, resolve } = Promise.withResolvers<undefined>();
      const entry: TrackedMutation = {
        name: input.operation.name ?? "anonymous",
        start: performance.now(),
        done,
      };
      tracked.add(entry);
      mutation.start();
      finish = (status) => {
        mutation.settle(status);
        tracked.delete(entry);
        resolve(undefined);
      };
    }
    const mutationStarted = mutation !== undefined;
    let outcome: Outcome;
    try {
      outcome = { ok: true, result: execute() };
    } catch (error) {
      outcome = { ok: false, error };
    }
    return { _tag: "dispatched", outcome, mutationStarted, finish };
  };

  /** The result hooks (onResult), in list order, on one payload (see keepingPending). */
  const processPayload = (run: Run, ctx: Ctx, payload: GqlResult): GqlResult => {
    if (onResult.length === 0) {
      return mapPayloadErrors(payload, sentError);
    }
    let processed = mapPayloadErrors(payload, hookError);
    for (const hook of onResult) {
      const replacement = hook(processed, ctx, run.request);
      if (replacement !== undefined) {
        processed = mapPayloadErrors(keepingPending(processed, replacement), hookError);
      }
    }
    return mapPayloadErrors(processed, sentError);
  };

  const streamOptions = (
    run: Run,
    ctx: Ctx,
    first: StreamPayload | undefined,
    rest: PayloadSource | undefined,
  ): StreamOptions => ({
    first,
    rest,
    process: (payload) => processPayload(run, ctx, payload),
    failure: sourceFailure,
    controller: run.controller,
    clientSignal: run.request.signal,
    logger,
    onEnd: () => {
      endStream(run.request);
    },
    heartbeatMs: sseHeartbeatMs,
  });

  /**
   * Waits for a source setup that closeStreams() ended, and closes the stream it gives. Never
   * rejects: its rejection, or a failing close, concerns no one.
   */
  const retire = async (pending: PromiseOrValue<Executed>): Promise<void> => {
    try {
      await closeStreamed(await settle(pending));
    } catch {
      // Nobody reads it.
    }
  };

  /** execute (await the result) and encode: the result hooks, then the Response. */
  const encode = async (
    run: Run,
    dispatched: Dispatched,
    ctx: Ctx,
    operation: Operation,
  ): Promise<Response> => {
    const { outcome, mutationStarted } = dispatched;
    const { subscription } = run;
    let result: Executed | undefined;
    let failure: { readonly error: unknown } | undefined;
    if (outcome.ok) {
      try {
        const pending = outcome.result;
        if (subscription !== undefined && isPromiseLike(pending)) {
          // A source setup still pending when closeStreams() is called gets its 503 at once: the
          // setup's signal is aborted (kind `shutdown`), and what it settles with later is closed
          // as any unsent result, never waited for.
          const raced = await Promise.race([pending, subscription.closed]);
          if (raced === SHUTDOWN) {
            void retire(pending);
            return shuttingDown(run);
          }
          result = raced;
        } else {
          result = await settle(pending);
        }
      } catch (error) {
        failure = { error };
      }
    } else {
      failure = { error: outcome.error };
    }
    if (subscription?.shut === true) {
      // closeStreams() was called as the setup settled: its outcome is not sent, and the 503
      // goes out at once. The source closes in the background, so a held `return()` never
      // delays the answer (a failing close is logged by closeStreamed).
      if (result !== undefined && "events" in result) {
        closeUnsent(run, result);
      }
      return shuttingDown(run);
    }
    if (subscription !== undefined && (result === undefined || !("events" in result))) {
      // A one-shot answer (a setup that failed, or an errors-only result) is no longer
      // closeStreams()'s: a call while it is processed and framed would abort its body and turn
      // its error event and `complete` into an empty 200.
      subscription.untrack();
    }
    if (failure !== undefined || result === undefined) {
      const error = failure?.error;
      // Only an aborted execution takes the cancellation path. A started mutation never gets the
      // signal, so its failure is a real one (a write that failed), processed and reported as
      // usual even when the client has left. A mutation that failed before dispatch never
      // started, so like a query it is a cancellation once the client has left.
      if (!mutationStarted && run.controller.signal.aborted) {
        // The client left: nothing is reported, and the terminal path (onResponse) still runs.
        return new Response(null, { status: CLIENT_CLOSED_REQUEST });
      }
      result = errorResult([unexpected(error)]);
    }
    const streamed = "events" in result || "initialResult" in result;
    if (!mutationStarted && run.controller.signal.aborted) {
      // The client left before the result was encoded: a cancellation, with nothing reported or
      // sent, for a single result as for a stream. A subscription source that was still being set
      // up comes back from subscribe() as an errors-only result; a stream that already exists is
      // closed. A started mutation is never cancelled: its writes happened, so its
      // result is processed as usual.
      if (streamed) {
        closeUnsent(run, result);
      }
      return new Response(null, { status: CLIENT_CLOSED_REQUEST });
    }
    if ("events" in result) {
      // A subscription (process() refused one whose client does not accept text/event-stream).
      if (!run.accepted.eventStream) {
        closeUnsent(run, result);
        return transportError(run, `A subscription needs Accept: ${TEXT_EVENT_STREAM}.`, 406);
      }
      const options = streamOptions(run, ctx, undefined, subscriptionSource(result));
      if (subscription === undefined) {
        return sseResponse(options);
      }
      // From here the stream owns the tracking: it ends when the stream releases its source.
      subscription.streaming = true;
      return sseResponse({ ...options, onRelease: subscription.untrack });
    }
    if ("initialResult" in result) {
      const format = run.accepted.multipart;
      if (format === undefined) {
        closeUnsent(run, result);
        return transportError(
          run,
          `This operation uses @defer or @stream, which needs Accept: ${MULTIPART_MIXED}.`,
          406,
        );
      }
      const { initialResult, subsequentResults } = result;
      let first: StreamPayload;
      try {
        first = { result: processPayload(run, ctx, initialResult), hasNext: true };
      } catch (error) {
        // A failing result hook: stop the deferred work before the request fails.
        closeUnsent(run, result);
        throw error;
      }
      return multipartResponse(
        streamOptions(run, ctx, first, incrementalSource(subsequentResults)),
        format,
      );
    }
    const payload = processPayload(run, ctx, result);
    // A single result is JSON, unless the client accepts no JSON type or the operation is a
    // subscription (whose client reads a stream even when subscribe() answers at once).
    if (run.accepted.json !== undefined && operation.operation !== "subscription") {
      return respond(run, payload);
    }
    const single = streamOptions(run, ctx, { result: payload, hasNext: false }, undefined);
    return run.accepted.eventStream
      ? sseResponse(single)
      : multipartResponse(single, run.accepted.multipart ?? INCREMENTAL_SPEC_V02);
  };

  const process = async (run: Run): Promise<Response> => {
    const { request } = run;
    for (const hook of onRequest) {
      const early = await settle(hook(request));
      if (early !== undefined) {
        return early;
      }
    }

    // read
    const params = await read(run);
    if ("_tag" in params) {
      return params.response;
    }
    const query = params.query ?? "";

    // document cache
    const entry = documentOf(run, query);
    if ("_tag" in entry) {
      return entry.response;
    }
    const { document } = entry;
    const operation = selectOperation(document, params.operationName);
    if (operation === undefined) {
      const message =
        params.operationName === undefined
          ? "Must provide an operation name when the document contains several operations."
          : `Unknown operation named "${params.operationName}".`;
      return respond(run, errorResult([new GqlError(message)]));
    }
    if (operation.operation === "subscription" && !run.accepted.eventStream) {
      // Refused before the source starts: its events can only go out as GraphQL-over-SSE.
      return transportError(run, `A subscription needs Accept: ${TEXT_EVENT_STREAM}.`, 406);
    }
    if (operation.operation === "subscription" && closingStreams) {
      // A new subscription while closing (a reconnect over a kept-alive connection, say): the
      // 503 at once, with no context phase and no source setup.
      return shuttingDown(run);
    }
    if (run.accepted.multipart === RELAY_PAYLOADS && operation.operation === "query") {
      // Relay matches each deferred or streamed payload by its label (docs/plan.html R1): a
      // directive without one is refused before the context and any onExecute hook. Which ones
      // lack it is the selected operation's, cached; the refusal is this request's (its Accept).
      const key = operationEntry(entry, operation);
      let unlabelled = unlabelledOf.get(key);
      if (unlabelled === undefined) {
        unlabelled = unlabelledErrors(document, operation);
        unlabelledOf.set(key, unlabelled);
      }
      if (unlabelled.length > 0) {
        return respond(run, errorResult(unlabelled));
      }
    }
    const isMutation = operation.operation === "mutation";
    if (isMutation) {
      run.mutation = registerMutation(request);
      if (draining) {
        return respond(run, errorResult([serverDraining()]));
      }
    }

    // context
    const execution: Execution = { operationType: operation.operation };
    const context = await contextOf(run, { operation, document, params }, execution);
    if (context._tag === "answer") {
      return context.response;
    }
    const { ctx } = context;
    // A drain that started during the context phase refuses the mutation before any onExecute
    // hook can refuse it for another reason (the gate checks again right before dispatch).
    if (run.mutation !== undefined && draining) {
      return respond(run, errorResult([serverDraining()]));
    }

    // execute
    const input: ExecuteInput = {
      schema: run.schema.schema,
      operation,
      document,
      query,
      variables: params.variables,
      operationName: params.operationName,
      operationKey: operationEntry(entry, operation),
      request,
    };
    const dispatched = startExecution(run, input, () =>
      executeOperation({
        schema: run.schema,
        document,
        operation,
        variables: params.variables,
        context: ctx,
        execution,
        rootValue: options.rootValue,
        // The core's signal goes to query and subscription execution, never to mutations.
        signal: isMutation ? undefined : run.controller.signal,
        onSourceCleanup: (cleanup) => {
          // Only a logger that throws can make it reject.
          cleanedUp(cleanup).catch(() => undefined);
        },
      }),
    );
    if (dispatched._tag === "answer") {
      return dispatched.response;
    }
    // A failure to build the answer (a throwing result hook) is a 500 (handle()'s catch).
    let status = 500;
    try {
      const response = await encode(run, dispatched, ctx, operation);
      status = response.status;
      return response;
    } finally {
      // A mutation's completion (mutationOf(req).settled, the drain) is published only once the
      // result hooks have seen its result, never on body consumption, with the answer's status.
      dispatched.finish(status);
      // A subscription answered with anything but its stream is no longer closeStreams()'s.
      if (run.subscription !== undefined && !run.subscription.streaming) {
        run.subscription.untrack();
      }
    }
  };

  const handle = async (request: Request): Promise<Response> => {
    const start = performance.now();
    const overlaps = !beginHandling(request);
    try {
      if (overlaps) {
        try {
          logger.warn(
            "gratos-server: a Request was passed to handle() while an earlier call on it is in flight; its per-request state is shared. Give each call its own Request: a new one built with the client's signal, or a request.clone() taken before the first call, whose signal may stop following the original's.",
          );
        } catch {
          // A throwing logger must not fail the request, nor leave this call counted.
        }
      }
      return await handleOwned(request, start);
    } finally {
      endHandling(request);
    }
  };

  const handleOwned = async (request: Request, start: number): Promise<Response> => {
    const controller = linkedController(request.signal);
    registerRequest(request, controller.signal, start);
    const run: Run = {
      request,
      controller,
      schema: engineSchema,
      generation,
      sentQuery: undefined,
      mediaType: GRAPHQL_RESPONSE_JSON,
      accepted: DEFAULT_ACCEPTED,
      errorsAsEvents: false,
      ctx: undefined,
      mutation: undefined,
      subscription: undefined,
    };
    let response: Response;
    try {
      if (ready !== undefined) {
        // Arrived during startup: pin the schema startup leaves (onServer may replace it).
        const started = await ready.then(
          () => true,
          () => false,
        );
        if (!started) {
          // A failed startup is reported once, where it failed (see `ready`).
          throw STARTUP_FAILED;
        }
        run.schema = engineSchema;
        run.generation = generation;
      }
      response = await process(run);
    } catch (error) {
      if (error !== STARTUP_FAILED) {
        logger.error("gratos-server: the request failed.", error);
      }
      response = respond(run, errorResult([unexpected(error)]), 500);
    } finally {
      run.mutation?.skip();
    }
    for (const hook of onResponse) {
      try {
        response = (await settle(hook(response, request, run.ctx))) ?? response;
      } catch (error) {
        logger.error("gratos-server: an onResponse hook failed.", error);
      }
    }
    return response;
  };

  return { handle, control };
};
