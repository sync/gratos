// Per-request state that hooks read through core exports, backed by WeakMaps keyed by the
// uncloned incoming Request (docs/plan.html M4a, "The core owns the abort signal").
import type { OperationDefinitionNode } from "graphql";

import type { MutationState } from "./types.ts";

interface RequestEntry {
  active: number;
  signal: AbortSignal | undefined;
  start: number | undefined;
  mutation: MutationState | undefined;
  streamEnded: boolean;
  operations: Set<OperationDefinitionNode> | undefined;
  answer: number | undefined;
  /** Detaches the core signal's listener that stops holding the Request (see `handling`). */
  detach: (() => void) | undefined;
}

const entries = new WeakMap<Request, RequestEntry>();

/**
 * The Requests a `handle()` call is working on, held strongly until the call returns or the core
 * signal aborts, whichever comes first. On Node, a Request built with a caller's signal follows it
 * only while the Request is reachable (undici forwards the abort through a WeakRef to the
 * Request's own controller), and nothing else need hold it while execution waits: a client's
 * abort would otherwise be lost to a garbage collection, and a resolver waiting on
 * `info.getAbortSignal()` would wait forever. Once the core signal has aborted there is nothing
 * left to forward, so a call that never returns (an executor that ignores the signal) pins its
 * Request only while its client is still there.
 */
const handling = new Set<Request>();

const entryOf = (request: Request): RequestEntry => {
  let entry = entries.get(request);
  if (entry === undefined) {
    entry = {
      active: 0,
      signal: undefined,
      start: undefined,
      mutation: undefined,
      streamEnded: false,
      operations: undefined,
      answer: undefined,
      detach: undefined,
    };
    entries.set(request, entry);
  }
  return entry;
};

/**
 * Counts a `handle()` call on `request`. Returns false when another call on the same Request
 * object is still working on it: the per-request state above is keyed by the Request, so the
 * calls share it (see `Server.handle`). Every call, a warned one included, is counted until its
 * `endHandling`, so a third call that overlaps only the second is warned about too.
 * @internal
 */
export const beginHandling = (request: Request): boolean => {
  const entry = entryOf(request);
  const first = entry.active === 0;
  entry.active += 1;
  handling.add(request);
  return first;
};

/** Ends one call counted by `beginHandling`. @internal */
export const endHandling = (request: Request): void => {
  const entry = entries.get(request);
  if (entry !== undefined && entry.active > 0) {
    entry.active -= 1;
  }
  if (entry === undefined || entry.active === 0) {
    handling.delete(request);
    // The listener captures the Request: a plugin that keeps the core signal after the call must
    // not keep the Request through it.
    entry?.detach?.();
    if (entry !== undefined) {
      entry.detach = undefined;
    }
  }
};

/**
 * The core's abort signal for a request: linked to `Request.signal` and aborted when the response
 * body is cancelled. It is the signal query and subscription execution receive (never mutations).
 */
export const signalOf = (request: Request): AbortSignal | undefined => entries.get(request)?.signal;

/** When `handle()` received the request, in `performance.now()` milliseconds. */
export const startOf = (request: Request): number | undefined => entries.get(request)?.start;

/** The mutation state of a request whose selected operation is a mutation, else `undefined`. */
export const mutationOf = (request: Request): MutationState | undefined =>
  entries.get(request)?.mutation;

/**
 * Whether the core has ended the request's streamed response itself (GraphQL-over-SSE or
 * multipart/mixed): its last payload and closing frame (`event: complete`, the close delimiter)
 * are in the body, which is closed after them. That is how the response ended, also when the
 * client leaves before it reads them to the end.
 */
export const streamEnded = (request: Request): boolean =>
  entries.get(request)?.streamEnded === true;

/** Records that the core has ended the request's streamed response (see streamEnded). */
export const endStream = (request: Request): void => {
  entryOf(request).streamEnded = true;
};

/**
 * The operation nodes the request's execution runs: the selected one, bound before the context
 * phase, and any an executor bound (`ExecuteInput.bindOperation`: one it runs from a rewritten or
 * re-parsed document). A resolver whose `info.operation` is one of them belongs to the request.
 */
export const operationsOf = (request: Request): ReadonlySet<OperationDefinitionNode> | undefined =>
  entries.get(request)?.operations;

/** Binds an operation node to the request's execution (see operationsOf). */
export const bindOperation = (request: Request, operation: OperationDefinitionNode): void => {
  const entry = entryOf(request);
  if (entry.operations === undefined) {
    entry.operations = new Set([operation]);
  } else {
    entry.operations.add(operation);
  }
};

/**
 * The HTTP status of the GraphQL answer the core built for the request's latest handle() call (a
 * request error, a refusal, a single result, a failure's 500), also when it went out as
 * GraphQL-over-SSE with a 200 (a client that accepts no JSON type): the status a JSON client
 * would have got. `undefined` for a streamed result (its payloads carry its outcome) and for a
 * transport answer (its status is the response's).
 */
export const answerStatusOf = (request: Request): number | undefined =>
  entries.get(request)?.answer;

/** Records the status of the answer the core built for the request (see answerStatusOf). */
export const recordAnswer = (request: Request, status: number): void => {
  entryOf(request).answer = status;
};

/** A mutation's started/settled signals, with the functions that publish them. */
export interface MutationTracker {
  readonly state: MutationState;
  /** Publishes `started: true`; the settle promise must be passed once execution is under way. */
  readonly start: () => void;
  /** Publishes `settled`, with the status of the answer built from the mutation's result. */
  readonly settle: (status: number) => void;
  /** Publishes `started: false` (and `settled`) unless the mutation already started. */
  readonly skip: () => void;
  readonly isStarted: () => boolean;
}

export const registerRequest = (request: Request, signal: AbortSignal, start: number): void => {
  const entry = entryOf(request);
  entry.signal = signal;
  entry.start = start;
  entry.answer = undefined;
  // The abort has nothing left to reach once the core signal aborted (see `handling`).
  entry.detach?.();
  entry.detach = undefined;
  if (signal.aborted) {
    handling.delete(request);
    return;
  }
  const listening = new AbortController();
  signal.addEventListener(
    "abort",
    () => {
      // An overlapping call (warned about) may still wait on the Request's signal: keep it.
      const current = entries.get(request);
      if (current?.signal === signal && current.active <= 1) {
        handling.delete(request);
      }
    },
    { once: true, signal: listening.signal },
  );
  entry.detach = () => {
    listening.abort();
  };
};

export const registerMutation = (request: Request): MutationTracker => {
  const started = Promise.withResolvers<boolean>();
  const settled = Promise.withResolvers<undefined>();
  let state: "pending" | "started" | "skipped" = "pending";
  let status: number | undefined;
  const tracker: MutationTracker = {
    state: { started: started.promise, settled: settled.promise, status: () => status },
    start: () => {
      if (state === "pending") {
        state = "started";
        started.resolve(true);
      }
    },
    settle: (answered) => {
      status = answered;
      settled.resolve(undefined);
    },
    skip: () => {
      if (state === "pending") {
        state = "skipped";
        started.resolve(false);
        settled.resolve(undefined);
      }
    },
    isStarted: () => state === "started",
  };
  entryOf(request).mutation = tracker.state;
  return tracker;
};
