// The server core (docs/plan.html M4a): `createServer({ schema, context, plugins })` returns a
// Web-standard `handle(Request): Promise<Response>` that runs five phases (read, document cache,
// context, execute, encode) around the plugin hooks, plus `control` (replaceSchema, drain). The
// encode phase sends a single result as JSON, incremental results as multipart/mixed in the
// negotiated format (M4b, D2) and subscription events as GraphQL-over-SSE (M4b).
import {
  AbortedGraphQLExecutionError,
  assertValidSchema,
  execute,
  getOperationAST,
  GraphQLError,
  parse,
  specifiedRules,
  validate,
} from "graphql";
import type {
  DirectiveNode,
  DocumentNode,
  ExecutionArgs,
  ExecutionResult,
  GraphQLSchema,
  InitialIncrementalExecutionResult,
  OperationDefinitionNode,
  ValidationRule,
} from "graphql";

import { abortAs, forwardAbort, isLinked, onCoreAbort } from "./abortReason.ts";
import type { AbortKind } from "./abortReason.ts";
import { DocumentCache, operationEntry } from "./documents.ts";
import type { DocumentEntry } from "./documents.ts";
import { asGraphQLError, serverDraining, serverShuttingDown } from "./errors.ts";
import {
  APPLICATION_JSON,
  DEFER_SPEC_2022,
  errorResult,
  executedFormat,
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
import type { Accepted, IncrementalFormat, MediaType } from "./http.ts";
import {
  hasIncrementalDirectives,
  incrementalExecutorOf,
  NoIncrementalMutationsRule,
  unlabelledDirectives,
} from "./incremental.ts";
import {
  beginHandling,
  bindOperation,
  endHandling,
  endStream,
  recordAnswer,
  registerMutation,
  registerRequest,
} from "./requestState.ts";
import type { MutationTracker } from "./requestState.ts";
import { enterOrRun, multipartResponse, sseResponse } from "./stream.ts";
import { subscribeOnce } from "./subscribe.ts";
import type { Enter, PayloadSource, StreamOptions, StreamPayload } from "./stream.ts";
import type {
  BaseServerOptions,
  ContextFactory,
  ContextInput,
  DrainOptions,
  ExecuteInput,
  Executor,
  ExecutorResult,
  IncrementalResults,
  Logger,
  Params,
  Phase,
  PhaseName,
  Plugin,
  PromiseOrValue,
  Server,
  ServerControl,
  ServerOptions,
} from "./types.ts";

const DEFAULT_DOCUMENT_CACHE_SIZE = 1000;
const DEFAULT_MAX_TOKENS = 10_000;
/** 1 MiB. */
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/**
 * `maxBodyBytes`, checked: a positive safe integer, or Infinity (no limit). Only `undefined`
 * means the default, so a JavaScript caller's `null` is refused, not silently replaced. A finite
 * limit stays at or below `Number.MAX_SAFE_INTEGER`, so comparing it with a declared
 * Content-Length as a Number is exact: a larger length can only round to a value that is still
 * larger than the limit.
 */
const maxBodyBytesOf = (value: number | undefined): number => {
  const limit = value === undefined ? DEFAULT_MAX_BODY_BYTES : value;
  if (limit !== Number.POSITIVE_INFINITY && !(Number.isSafeInteger(limit) && limit > 0)) {
    throw new RangeError(
      `gratos-server: maxBodyBytes must be a positive safe integer or Infinity, got ${String(limit)}.`,
    );
  }
  return limit;
};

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

/** A Promise as graphql-js tells one (isPromise): an object whose `then` is a function. */
const isPromiseLike = <T>(value: PromiseOrValue<T>): value is Promise<T> =>
  typeof value === "object" &&
  value !== null &&
  "then" in value &&
  typeof value.then === "function";

/** Awaits a hook's result only when it is a Promise, so synchronous hooks cost no microtask. */
const settle = async <T>(value: PromiseOrValue<T>): Promise<T> =>
  isPromiseLike(value) ? await value : value;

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

const unexpected = (originalError: unknown): GraphQLError =>
  new GraphQLError("Unexpected error.", {
    originalError: originalError instanceof Error ? originalError : undefined,
    extensions: { http: { status: 500 } },
  });

/**
 * Whether an incremental result's initial payload has the shape of `format`: graphql 17's always
 * carries `pending` (the work still to come), the 2022 one never does. Only the first payload is
 * checked: the guard is against an executor written for the other format, not a hostile one.
 */
const hasShapeOf = (initial: ExecutionResult, format: IncrementalFormat): boolean =>
  ("pending" in initial && Array.isArray(initial.pending)) === (format === INCREMENTAL_SPEC_V02);

/** graphql 17's initial payload, with the `pending` it has (ExecutionResult declares none). */
type Announcing = ExecutionResult & {
  readonly pending?: InitialIncrementalExecutionResult["pending"];
};

/**
 * A result hook's `replacement` of `given`, keeping graphql 17's `pending` when `given` has it and
 * the replacement leaves it out: `pending` only announces the work to come (ids, paths, labels),
 * so a hook that rebuilds the initial payload from its data, errors and extensions never makes
 * the response refer to ids it never announced. Every other member is the hook's: one that leaves
 * out `incremental` or `completed` (to redact them, say) sends the payload without them.
 */
const keepingPending = (given: Announcing, replacement: Announcing): Announcing =>
  replacement.pending === undefined && given.pending !== undefined
    ? { ...replacement, pending: given.pending }
    : replacement;

/**
 * The executor that runs when no plugin claims the operation. Subscriptions always go through
 * graphql-js's subscription pipeline, with the core holding the source's iterator (see
 * subscribe.ts). Queries and mutations go through `execute()`, or, when the schema declares
 * @defer or @stream (`execute()` throws on such a schema, even for an operation that uses
 * neither), through the incremental executor of the negotiated format (incrementalExecutorOf).
 */
const defaultExecutor = (
  operation: OperationDefinitionNode,
  args: ExecutionArgs,
  signal: AbortSignal | undefined,
  enter: Enter,
  logger: Logger,
  format: IncrementalFormat | undefined,
): PromiseOrValue<ExecutorResult> => {
  if (operation.operation === "subscription") {
    // A throwing wrapper still closes the source (directly).
    return subscribeOnce(args, enter, (run) =>
      enterOrRun(enter, logger, "gratos-server: a wrapExecution wrapper failed on a close.", run),
    );
  }
  // The signal of the entry it runs in (see startExecution): the core's, or a claim's next()'s.
  const run = signal === args.abortSignal ? args : { ...args, abortSignal: signal };
  return hasIncrementalDirectives(run.schema) ? incrementalExecutorOf(format)(run) : execute(run);
};

/** A rejected pull (a failed subscription source) as the GraphQL error the client gets. */
const sourceFailure = (error: unknown): GraphQLError => {
  if (error instanceof GraphQLError) {
    return error;
  }
  return error instanceof Error
    ? new GraphQLError(error.message, { originalError: error })
    : unexpected(error);
};

/** A subscription's events as stream payloads. */
const subscriptionSource = (
  events: AsyncGenerator<ExecutionResult, void, void>,
): PayloadSource => ({
  next: async () => {
    const pulled = await events.next();
    return pulled.done === true
      ? pulled
      : { done: false, value: { result: pulled.value, hasNext: true } };
  },
  return: async () => {
    await events.return();
  },
});

/**
 * The subsequent payloads of an incremental result as stream payloads. Each pull and the close
 * run inside the request's execution wrappers (`wrapExecution`): graphql-js runs deferred work
 * from a pull, and closes the @stream sources (their `return()`, a generator's `finally`) from
 * the close.
 */
const incrementalSource = (
  results: IncrementalResults["subsequentResults"],
  enter: Enter,
  logger: Logger,
): PayloadSource => ({
  next: async () => {
    let pull: ReturnType<typeof results.next> | undefined;
    let entered: ReturnType<typeof results.next>;
    try {
      entered = enter(() => {
        pull = results.next();
        return pull;
      });
    } catch (error) {
      // A wrapper that threw after starting the pull leaves it pending until the stream stops
      // the source: its rejection then (an abort) is observed here, never unhandled, and the
      // wrapper's error stays the failure.
      void pull?.catch(() => {});
      throw error;
    }
    const pulled = await entered;
    return pulled.done === true
      ? pulled
      : { done: false, value: { result: pulled.value, hasNext: pulled.value.hasNext } };
  },
  // A throwing wrapper still closes the results (directly).
  return: async () => {
    await enterOrRun(
      enter,
      logger,
      "gratos-server: a wrapExecution wrapper failed on a close.",
      () => results.return(),
    );
  },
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

const settled = (): void => {};

const directEnter: Enter = (run) => run();

const DEFAULT_ACCEPTED: Accepted = {
  json: GRAPHQL_RESPONSE_JSON,
  multipart: undefined,
  eventStream: false,
};

/** The abandoned executions of a request that dispatched nothing. */
const noneAbandoned: ReadonlySet<Promise<void>> = new Set();

/** The claims of an operation no plugin claims (and of every subscription). */
const noClaims: ReadonlyArray<Executor> = [];

/**
 * A controller that aborts when `incoming` (the Request's signal: the client left) does, with
 * `incoming`'s own reason (the client's, or the core's for a claim's signal linked to its caller's).
 * With `enter`, that abort runs inside the request's execution wrappers: execution's listeners on
 * the controller's signal close sources (graphql-js closes the @stream sources from its own).
 */
const linkedController = (
  incoming: AbortSignal,
  enter?: Enter,
  logger?: Logger,
): AbortController => {
  const controller = new AbortController();
  const abort = (): void => {
    forwardAbort(controller, incoming);
  };
  if (incoming.aborted) {
    abort();
    return controller;
  }
  const onAbort = (): void => {
    if (!isLinked(controller)) {
      return;
    }
    if (enter === undefined || logger === undefined) {
      abort();
      return;
    }
    // Inside an EventTarget listener a throwing wrapper would be an uncaught exception and
    // leave the core signal unaborted (sources never told to stop): log it and abort anyway.
    enterOrRun(
      enter,
      logger,
      "gratos-server: a wrapExecution wrapper failed on a client abort.",
      abort,
    );
  };
  // Linked before the listener is added, so an abort that fires while it is being added is followed.
  onCoreAbort(controller, () => {
    incoming.removeEventListener("abort", onAbort);
  });
  incoming.addEventListener("abort", onAbort, { once: true });
  return controller;
};

/** What the executor call gave: its result (maybe a Promise), or what it threw. */
type Outcome =
  | { readonly ok: true; readonly result: PromiseOrValue<ExecutorResult> }
  | { readonly ok: false; readonly error: unknown };

/** An execution that went past the gate (or failed before it), with its completion. */
interface Dispatched {
  readonly _tag: "dispatched";
  readonly outcome: Outcome;
  /**
   * The executions a wrapper left running: each entry into the wrappers that ran an executor
   * (the core's executor call, or the entry around a claim's `next()`) and then threw. Each is
   * kept, from inside the entry before the wrapper can throw, as a promise that settles (never
   * rejects) once the execution has settled and a stream it gave is closed (nobody else holds
   * it), and leaves the set then. Once one is kept, so is every `next()` execution still running
   * whose own wrapper did not throw (the claim that called it may be the abandoned one, which
   * nobody waits for). An executor may call `next()` later, also while the request waits for
   * them, so the set is read until it is empty (see settleAbandoned).
   */
  readonly abandoned: ReadonlySet<Promise<void>>;
  /** Whether a mutation's executor was called (false when it failed before dispatch). */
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
  let schema = options.schema;
  assertValidSchema(schema);
  const maxBodyBytes = maxBodyBytesOf(options.maxBodyBytes);
  const sseHeartbeatMs = sseHeartbeatMsOf(options.sseHeartbeatMs);
  let generation = 0;
  const cache = new DocumentCache(options.documentCacheSize ?? DEFAULT_DOCUMENT_CACHE_SIZE);
  /** Each selected operation's @defer and @stream directives without a label (docs/plan.html R1). */
  const unlabelledOf = new WeakMap<object, ReadonlyArray<DirectiveNode>>();
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const logger: Logger = options.logger ?? console;
  const hideSuggestions = plugins.some((plugin) => plugin.hideSuggestions === true);
  // graphql's specified rules, plus every plugin's. A schema that declares @defer or @stream also
  // gets NoIncrementalMutationsRule, with or without incremental(): its queries run through
  // legacyExecuteIncrementally, which would let a deferred mutation outlive drain().
  const pluginRules = plugins
    .flatMap((plugin) => plugin.validationRules ?? [])
    .filter((rule) => rule !== NoIncrementalMutationsRule);
  const validationRules: ReadonlyArray<ValidationRule> | undefined =
    pluginRules.length === 0 ? undefined : [...specifiedRules, ...pluginRules];
  const incrementalValidationRules: ReadonlyArray<ValidationRule> = [
    ...specifiedRules,
    ...pluginRules,
    NoIncrementalMutationsRule,
  ];

  /** The rules the core validates `forSchema`'s documents with (what onReady is given). */
  const rulesFor = (forSchema: GraphQLSchema): ReadonlyArray<ValidationRule> =>
    hasIncrementalDirectives(forSchema)
      ? incrementalValidationRules
      : (validationRules ?? specifiedRules);

  // Hook lists are built once: a hook that no plugin defines costs nothing per request.
  const onServer = hooksOf(plugins, "onServer");
  const onReady = hooksOf(plugins, "onReady");
  const onRequest = hooksOf(plugins, "onRequest");
  const onParams = hooksOf(plugins, "onParams");
  const onPhase = hooksOf(plugins, "onPhase");
  const onContext = hooksOf(plugins, "onContext");
  const onExecute = hooksOf(plugins, "onExecute");
  const onResult = hooksOf(plugins, "onResult");
  const onResponse = hooksOf(plugins, "onResponse");
  // The first wrapper is the outermost.
  const wrapExecution = hooksOf(plugins, "wrapExecution").toReversed();
  const singleWrapper = wrapExecution.length === 1 ? wrapExecution[0] : undefined;
  const noWrappers = wrapExecution.length === 0;

  /** Composes 2+ plugin execution wrappers around `run` (the server's `entryOf` below handles 0 and 1 directly). */
  const enterExecution = <T>(request: Request, run: () => T): T => {
    let wrapped = run;
    for (const hook of wrapExecution) {
      const inner = wrapped;
      wrapped = () => hook(request, inner);
    }
    return wrapped();
  };

  /**
   * A request's entry into its execution wrappers. Every entry enters them, also one made while
   * they are running (an executor calling `next()` from the executor call): the code that makes
   * it may run in another context by then (a listener an EventEmitterAsyncResource calls in the
   * context it was created in, another request's, say), so only the wrappers know whether they
   * are in effect. A wrapper entered again with its own state in effect can run `run` directly.
   */
  const entryOf = (request: Request): Enter =>
    noWrappers
      ? directEnter
      : singleWrapper !== undefined
        ? (run) => singleWrapper(request, run)
        : (run) => enterExecution(request, run);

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
  const checkReady = (checked: GraphQLSchema): void => {
    if (onReady.length === 0) {
      return;
    }
    const ready = { schema: checked, validationRules: rulesFor(checked) };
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
      assertValidSchema(next);
      // A refusal throws before anything changes: the current schema and generation keep serving.
      if (!starting) {
        checkReady(next);
      }
      schema = next;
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
          checkReady(schema);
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
      checkReady(schema);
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
    schema: GraphQLSchema;
    generation: number;
    /** The JSON type single results and request errors use. */
    mediaType: MediaType;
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
    /** Enters the request's execution wrappers (`wrapExecution`; see entryOf). */
    readonly enter: Enter;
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
  const respond = (run: Run, result: ExecutionResult, status?: number): Response => {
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
        enter: run.enter,
        clientSignal: run.request.signal,
        logger,
        onEnd: () => {
          endStream(run.request);
        },
        heartbeatMs: sseHeartbeatMs,
      });
    }
    return jsonResponse(result, answered, run.mediaType, () => {
      abortInside(run, "client");
    });
  };

  /**
   * Closes a streamed result inside the request's execution wrappers (its sources' cleanup runs
   * there); a cleanup that fails is logged and never changes the answer.
   */
  const closeStreamed = async (run: Run, result: ExecutorResult): Promise<void> => {
    const message = "gratos-server: a wrapExecution wrapper failed on a close.";
    try {
      // A throwing wrapper still closes the result (directly).
      if (Symbol.asyncIterator in result) {
        await enterOrRun(run.enter, logger, message, () => result.return());
      } else if ("initialResult" in result) {
        await enterOrRun(run.enter, logger, message, () => result.subsequentResults.return());
      }
    } catch (error) {
      logger.error("gratos-server: closing a streamed result failed.", error);
    }
  };

  /**
   * Closes a streamed result that is not sent (a refusal, a client that left, a failing result
   * hook). The core signal aborts first, inside the execution wrappers (graphql-js closes @stream
   * sources from its listener on it), so a cleanup that waits on it, or on a pending pull, ends.
   * The answer that follows (a 406, a failing hook's 500) gets a controller of its own,
   * aborted only when the client leaves: the core signal no longer says whether it is there.
   * A throwing wrapper is logged; the signal still aborts and the result still closes.
   */
  const closeUnsent = async (run: Run, result: ExecutorResult): Promise<void> => {
    abortInside(run, "unsent");
    run.controller = linkedController(run.request.signal);
    await closeStreamed(run, result);
  };

  /** Whether the request is a mutation (not started yet) and the drain has begun. */
  const drainRefuses = (run: Run): boolean => run.mutation !== undefined && draining;

  /**
   * The answer for an operation stopped before it started (a context or onExecute refusal, or a
   * context failure), with one precedence: the drain (503 SERVER_DRAINING for an unstarted
   * mutation), then a disconnect (499, a cancellation: nothing to send), then the refusal itself,
   * or a masked 500 for an error that is not a GraphQLError.
   */
  const notStarted = (run: Run, error: unknown): Response => {
    if (drainRefuses(run)) {
      return respond(run, errorResult([serverDraining()]));
    }
    if (run.controller.signal.aborted) {
      return new Response(null, { status: CLIENT_CLOSED_REQUEST });
    }
    return respond(run, errorResult([error instanceof GraphQLError ? error : unexpected(error)]));
  };

  /**
   * A failure of the HTTP exchange itself, not of the GraphQL request: an unsupported Accept or
   * Content-Type, a body over `maxBodyBytes` (413), a body that is not a GraphQL-over-HTTP
   * request, or a streamed response the client does not accept. It is JSON with its status (the
   * M4a HTTP matrix) for every client, an SSE-only one included: only GraphQL request errors go
   * out as GraphQL-over-SSE events.
   */
  /**
   * Aborts the core signal inside the request's execution wrappers (a JSON body cancelled
   * unread), so its listeners (signalOf, a source's cleanup) run there, as on every other abort
   * the core makes, with a reason of `kind` (abortReason.ts). A throwing wrapper is logged and the
   * signal aborted anyway.
   */
  const abortInside = (run: Run, kind: AbortKind): void => {
    const { controller } = run;
    enterOrRun(
      run.enter,
      logger,
      "gratos-server: a wrapExecution wrapper failed on an abort.",
      () => {
        abortAs(controller, kind);
      },
    );
  };

  /**
   * The 503 of a subscription refused or ended by closeStreams(): JSON with its status for every
   * client, an SSE-only one included (as a transport error is), so the client fails the
   * connection and subscribes again, never taking it for a stream that completed.
   */
  const shuttingDown = (run: Run): Response =>
    jsonResponse(errorResult([serverShuttingDown()]), 503, run.mediaType, () => {
      abortInside(run, "client");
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
        abortInside(run, "shutdown");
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

  const transportError = (run: Run, message: string, status: number): Response =>
    jsonResponse(errorResult([new GraphQLError(message)]), status, run.mediaType, () => {
      abortInside(run, "client");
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
    for (const hook of onParams) {
      try {
        params = (await settle(hook(params, request))) ?? params;
      } catch (error) {
        const graphQLError = asGraphQLError(
          error,
          error instanceof Error ? error.message : "Invalid request.",
        );
        // Always a 400 (the plan's contract), whatever status the error carries; its extensions
        // stay in the payload.
        return answer(respond(run, errorResult([graphQLError]), 400));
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
    let document: DocumentNode;
    const parseStart = performance.now();
    try {
      // With locations: `document.loc.source.body` is the validated text (apq() relies on it).
      document = parse(query, { maxLexicalTokens: maxTokens });
    } catch (error) {
      reportPhase(run.request, "parse", parseStart, performance.now());
      return answer(respond(run, errorResult([asGraphQLError(error, "Syntax error.")])));
    }
    const validateStart = performance.now();
    reportPhase(run.request, "parse", parseStart, validateStart);
    const rules = hasIncrementalDirectives(run.schema)
      ? incrementalValidationRules
      : validationRules;
    const errors = validate(run.schema, document, rules, { hideSuggestions });
    reportPhase(run.request, "validate", validateStart, performance.now());
    if (errors.length > 0) {
      return answer(respond(run, errorResult(errors)));
    }
    return cache.set(run.generation, query, document);
  };

  /** context: the factory, then onContext. A failure answers the request. */
  const contextOf = async (
    run: Run,
    input: ContextInput,
  ): Promise<Answer | { readonly _tag: "context"; readonly ctx: Ctx }> => {
    try {
      const produced = contextFactory(run.request, input);
      const ctx = isPromiseLike(produced) ? await produced : produced;
      run.ctx = ctx;
      for (const hook of onContext) {
        await settle(hook(ctx, run.request, input.operation));
      }
      return { _tag: "context", ctx };
    } catch (error) {
      if (!(error instanceof GraphQLError)) {
        logger.error("gratos-server: the context phase failed.", error);
      }
      return answer(notStarted(run, error));
    }
  };

  /**
   * The gate, executor choice and executor call, in one synchronous step: every onExecute hook
   * runs (so a refusal anywhere in the list refuses), the first executor returned is chosen, the
   * drain gate and the no-late-start check run, the mutation is published as started and
   * registered in the tracked set, and the executor is called. Every mutation is therefore either
   * tracked or never started. The caller publishes its completion (`finish`) once the result
   * hooks have run.
   */
  const startExecution = (
    run: Run,
    input: ExecuteInput,
    args: ExecutionArgs,
  ): Answer | Dispatched => {
    let claims: Array<Executor> | undefined;
    try {
      for (const hook of onExecute) {
        const claimed = hook(input, args);
        if (claimed !== undefined) {
          (claims ??= []).push(claimed);
        }
      }
    } catch (error) {
      // A refusal, or an unstarted mutation once the drain has begun, answers here (notStarted's
      // precedence: drain, disconnect, refusal).
      if (error instanceof GraphQLError || drainRefuses(run)) {
        return answer(notStarted(run, error));
      }
      // Any other throw is a failure of the request, before anything started: encode reports it,
      // or cancels it once the client has left.
      return {
        _tag: "dispatched",
        outcome: { ok: false, error },
        abandoned: noneAbandoned,
        mutationStarted: false,
        finish: noop,
      };
    }
    // The first claim runs. A subscription always runs through subscribe(): a claim cannot
    // answer it (an executor such as legacyExecuteIncrementally would return a one-shot result),
    // so its claims are ignored once every hook has had its say.
    const { enter } = run;
    const abandoned = new Set<Promise<void>>();
    /** The `next()` executions still running whose entry succeeded, until one is abandoned. */
    let running: Set<Promise<void>> | undefined = new Set();
    const keep = (done: Promise<void>): void => {
      abandoned.add(done);
      void done.then(() => {
        abandoned.delete(done);
      });
    };
    /**
     * Keeps an execution a wrapper left running until it settles (see Dispatched), observed at
     * once: it may reject while an executor that caught the wrapper's error still works on its
     * answer. Nobody reads its result, so a query's is stopped at once through its entry's own
     * signal, inside the wrappers; the core's entry has none (the request fails, and
     * settleAbandoned stops it with the core signal), and a mutation's is never stopped.
     */
    const abandon = (
      result: PromiseOrValue<ExecutorResult>,
      controller: AbortController | undefined,
    ): void => {
      keep(retire(run, result));
      // A next() an abandoned claim made (or makes) may have succeeded: it is kept too.
      for (const done of running ?? []) {
        keep(done);
      }
      running = undefined;
      if (controller !== undefined) {
        enterOrRun(
          enter,
          logger,
          "gratos-server: a wrapExecution wrapper failed on an abort.",
          () => {
            abortAs(controller, "abandoned");
          },
        );
      }
    };
    const chosen = input.operation.operation === "subscription" ? noClaims : (claims ?? noClaims);
    /**
     * Enters the wrappers to run executor `index` (a claim, else the default), keeping what it
     * returned from inside the entry: a wrapper that throws after running it leaves that
     * execution running (see `abandoned`). A successful entry's result is returned as is. The
     * core's entry (index 0) runs with the core signal; a claim's `next()` of a query runs with a
     * signal of its own, linked to `signal`, the signal of the entry that called the claim: bound
     * when the claim is called, so a `next()` it makes later (after an await, from a queue) is
     * still stopped with it (see abandon).
     */
    const enterExecutor = (
      index: number,
      signal: AbortSignal | undefined,
    ): PromiseOrValue<ExecutorResult> => {
      const controller = index > 0 && signal !== undefined ? linkedController(signal) : undefined;
      const own = controller?.signal ?? signal;
      const claim = chosen[index];
      let ran: { readonly result: PromiseOrValue<ExecutorResult> } | undefined;
      let result: PromiseOrValue<ExecutorResult>;
      try {
        result = enter(() => {
          // Its `next` is the executor that would have run without it (the next claim in list
          // order, else the default), bound to the request: an executor may call it later, from
          // outside the executor call (an event emitter's callback, a queue), and the work still
          // runs in the wrappers.
          const executed =
            claim === undefined
              ? defaultExecutor(input.operation, args, own, enter, logger, input.incrementalFormat)
              : claim(() => enterExecutor(index + 1, own), own);
          ran = { result: executed };
          return executed;
        });
      } catch (error) {
        // The wrapper's error stays the failure.
        if (ran !== undefined) {
          abandon(ran.result, controller);
        }
        throw error;
      }
      if (index > 0 && isPromiseLike(result)) {
        // Kept until it settles (its result stays the caller's): see Dispatched.
        const done = result.then(settled, settled);
        if (running === undefined) {
          keep(done);
        } else {
          const pending = running;
          pending.add(done);
          void done.then(() => {
            pending.delete(done);
          });
        }
      }
      return result;
    };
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
        name: input.operation.name?.value ?? "anonymous",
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
    try {
      return {
        _tag: "dispatched",
        // Inside the execution wrappers (`wrapExecution`), which carry request-local state
        // into the resolvers.
        outcome: { ok: true, result: enterExecutor(0, args.abortSignal ?? undefined) },
        abandoned,
        mutationStarted,
        finish,
      };
    } catch (error) {
      return {
        _tag: "dispatched",
        outcome: { ok: false, error },
        abandoned,
        mutationStarted,
        finish,
      };
    }
  };

  /** The result hooks (onResult), in list order, on one payload (see keepingPending). */
  const processPayload = (run: Run, ctx: Ctx, payload: ExecutionResult): ExecutionResult => {
    if (onResult.length === 0) {
      return payload;
    }
    let processed = payload;
    for (const hook of onResult) {
      const replacement = hook(processed, ctx, run.request);
      processed = replacement === undefined ? processed : keepingPending(processed, replacement);
    }
    return processed;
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
    enter: run.enter,
    clientSignal: run.request.signal,
    logger,
    onEnd: () => {
      endStream(run.request);
    },
    heartbeatMs: sseHeartbeatMs,
  });

  /**
   * Waits for an execution a throwing wrapper left running, and closes a stream it gives, as any
   * unsent one (inside the execution wrappers). Never rejects: its rejection, a failing close and
   * that failure's logging concern no one.
   */
  const retire = async (run: Run, pending: PromiseOrValue<ExecutorResult>): Promise<void> => {
    try {
      const result = await settle(pending);
      if (Symbol.asyncIterator in result || "initialResult" in result) {
        await closeStreamed(run, result);
      }
    } catch {
      // Nobody reads it.
    }
  };

  /**
   * Waits for the executions a throwing wrapper left running (see Dispatched), until none is
   * left: also the work one of them starts while the request waits (a later `next()`). A
   * started mutation never gets the core signal: it stays tracked (the drain waits) until its
   * work has settled. A query or subscription is stopped first: the core signal aborts (one
   * waiting on it settles only then, while its client may stay connected), and the answer that
   * follows gets a controller of its own (see closeUnsent), so a connected client's error answer
   * is not taken for a disconnect.
   */
  const settleAbandoned = async (
    run: Run,
    abandoned: ReadonlySet<Promise<void>>,
    mutationStarted: boolean,
  ): Promise<void> => {
    if (abandoned.size === 0) {
      return;
    }
    if (!mutationStarted) {
      abortInside(run, "abandoned");
      run.controller = linkedController(run.request.signal);
    }
    while (abandoned.size > 0) {
      await Promise.all(abandoned);
    }
  };

  /** execute (await the executor) and encode: the result hooks, then the Response. */
  const encode = async (
    run: Run,
    dispatched: Dispatched,
    ctx: Ctx,
    operation: OperationDefinitionNode,
  ): Promise<Response> => {
    const { outcome, abandoned, mutationStarted } = dispatched;
    const { subscription } = run;
    let result: ExecutorResult | undefined;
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
            void retire(run, pending);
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
      if (result !== undefined && Symbol.asyncIterator in result) {
        closeUnsent(run, result).catch(() => undefined);
      }
      return shuttingDown(run);
    }
    if (subscription !== undefined && (result === undefined || !(Symbol.asyncIterator in result))) {
      // A one-shot answer (a setup that failed, or an errors-only result) is no longer
      // closeStreams()'s: a call while it is processed and framed would abort its body and turn
      // its error event and `complete` into an empty 200.
      subscription.untrack();
    }
    // What a throwing wrapper left running (see Dispatched): waited for when the request failed,
    // and for a started mutation whatever its executor answered (one that caught the wrapper's
    // error and answered anyway), so the mutation stays tracked until that work settles. A
    // query's, whose executor answered anyway, was stopped on its own signal, and the answer
    // does not wait for it.
    if (failure !== undefined || mutationStarted) {
      await settleAbandoned(run, abandoned, mutationStarted);
    }
    if (failure !== undefined || result === undefined) {
      const error = failure?.error;
      // Only an aborted execution takes the cancellation path. A started mutation never gets the
      // signal, so its failure is a real one (a write that failed), processed and reported as
      // usual even when the client has left. A mutation that failed before dispatch never
      // started, so like a query it is a cancellation once the client has left.
      if (
        error instanceof AbortedGraphQLExecutionError ||
        (!mutationStarted && run.controller.signal.aborted)
      ) {
        // The client left: nothing is reported, and the terminal path (onResponse) still runs.
        return new Response(null, { status: CLIENT_CLOSED_REQUEST });
      }
      result = errorResult([unexpected(error)]);
    }
    const streamed = Symbol.asyncIterator in result || "initialResult" in result;
    if (streamed && operation.operation === "mutation") {
      // Only a custom executor streams a mutation's result (the default one never does:
      // NoIncrementalMutationsRule). No encoder may pull it: its work would run after
      // mutationOf(req).settled and drain() have resolved. It is closed here, before the
      // mutation's completion is published, without the core signal (a started mutation never
      // gets it), and the request fails.
      logger.error("gratos-server: an executor streamed the result of a mutation.");
      await closeStreamed(run, result);
      if (run.controller.signal.aborted) {
        return new Response(null, { status: CLIENT_CLOSED_REQUEST });
      }
      return respond(run, errorResult([unexpected(undefined)]), 500);
    }
    if (!mutationStarted && run.controller.signal.aborted) {
      // The client left before the result was encoded: a cancellation, with nothing reported or
      // sent, for a single result as for a stream. A query's executor that ignores the signal
      // (graphql-jit) still settles with a result, which nobody reads. A subscription source
      // that was still being set up comes back from subscribe() as an errors-only result
      // (graphql's AbortError at the field); a stream that already exists is closed (the signal
      // is aborted, so `return()` cannot wait on a pull). A started mutation is never cancelled:
      // its writes happened, so its result is processed as usual.
      if (streamed) {
        await closeUnsent(run, result);
      }
      return new Response(null, { status: CLIENT_CLOSED_REQUEST });
    }
    if (Symbol.asyncIterator in result) {
      // A subscription (process() refused one whose client does not accept text/event-stream).
      if (!run.accepted.eventStream) {
        await closeUnsent(run, result);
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
        await closeUnsent(run, result);
        return transportError(
          run,
          `This operation uses @defer or @stream, which needs Accept: ${MULTIPART_MIXED}.`,
          406,
        );
      }
      const { initialResult, subsequentResults } = result;
      if (!hasShapeOf(initialResult, executedFormat(format))) {
        // An executor written for the other format (one that runs legacyExecuteIncrementally
        // whatever was negotiated, say): nothing is sent in a format the client did not ask for.
        // The result is closed as any unsent one, and the request fails with a 500 that is JSON
        // for every client, as a transport error is: an SSE-only one would otherwise get a 200
        // SSE error event (respond()).
        try {
          logger.error(
            `gratos-server: an executor returned incremental results in another format than the negotiated ${format}.`,
          );
        } catch {
          // A throwing logger never skips the close, nor changes the answer.
        }
        await closeUnsent(run, result);
        recordAnswer(run.request, 500);
        return jsonResponse(errorResult([unexpected(undefined)]), 500, run.mediaType, () => {
          abortInside(run, "client");
        });
      }
      let first: StreamPayload;
      try {
        first = { result: processPayload(run, ctx, initialResult), hasNext: true };
      } catch (error) {
        // A failing result hook: stop the deferred work before the request fails.
        await closeUnsent(run, result);
        throw error;
      }
      return multipartResponse(
        streamOptions(run, ctx, first, incrementalSource(subsequentResults, run.enter, logger)),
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
      : multipartResponse(single, run.accepted.multipart ?? DEFER_SPEC_2022);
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
    const operation = getOperationAST(document, params.operationName);
    if (operation === null || operation === undefined) {
      const message =
        params.operationName === undefined
          ? "Must provide an operation name when the document contains several operations."
          : `Unknown operation named "${params.operationName}".`;
      return respond(run, errorResult([new GraphQLError(message)]));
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
        unlabelled = unlabelledDirectives(document, operation);
        unlabelledOf.set(key, unlabelled);
      }
      if (unlabelled.length > 0) {
        return respond(
          run,
          errorResult(
            unlabelled.map(
              (directive) =>
                new GraphQLError(
                  `@${directive.name.value} needs a label with Accept: ${MULTIPART_MIXED}; ${RELAY_PAYLOADS}: Relay matches each deferred or streamed payload by its label.`,
                  { nodes: [directive] },
                ),
            ),
          ),
        );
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
    bindOperation(request, operation);
    const context = await contextOf(run, { operation, document, params });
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
    const args: ExecutionArgs = {
      schema: run.schema,
      document,
      operationName: params.operationName,
      variableValues: params.variables,
      contextValue: ctx,
      rootValue: options.rootValue,
      hideSuggestions,
      // The core's signal goes to query and subscription execution, never to mutations.
      abortSignal: isMutation ? undefined : run.controller.signal,
    };
    const input: ExecuteInput = {
      operation,
      document,
      operationName: params.operationName,
      operationKey: operationEntry(entry, operation),
      request,
      incrementalFormat:
        run.accepted.multipart === undefined ? undefined : executedFormat(run.accepted.multipart),
      phase: (name, start, end) => {
        reportPhase(request, name, start, end);
      },
      bindOperation: (bound) => {
        bindOperation(request, bound);
      },
    };
    const dispatched = startExecution(run, input, args);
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
    const enter = entryOf(request);
    // The client leaving aborts the core signal inside the execution wrappers.
    const controller = linkedController(request.signal, enter, logger);
    registerRequest(request, controller.signal, start);
    const run: Run = {
      request,
      controller,
      schema,
      generation,
      mediaType: GRAPHQL_RESPONSE_JSON,
      accepted: DEFAULT_ACCEPTED,
      errorsAsEvents: false,
      ctx: undefined,
      mutation: undefined,
      subscription: undefined,
      enter,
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
        run.schema = schema;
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
