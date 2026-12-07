// Why the core aborted one of its own signals (docs/plan.html F5, "Reasons"). Internal: the core
// gives each abort it makes a reason, and the Effect layer, in the same package, reads its kind to
// tell the client leaving from the core stopping work itself. Not exported from the package entry.
//
// A reason is an AbortError DOMException with the message of a default abort reason, so whatever
// reads it (graphql-js's AbortedGraphQLExecutionError, a source that rethrows `signal.reason`)
// sees what it saw before; only its kind, kept here, tells it apart.

/**
 * What made the core abort a signal:
 * - `client`: the client left, seen as a body cancel (a streamed body, or a JSON body cancelled
 *   unread). The client's own abort (`Request.signal`) keeps the reason it came with instead;
 * - `source`: a subscription source failed, and the stream stops its executor;
 * - `stream`: a streamed response failed (a result hook threw, a payload could not be serialized);
 * - `unsent`: a streamed result is never sent (a refusal, a failing result hook);
 * - `abandoned`: a wrapper left an execution running;
 * - `shutdown`: `control.closeStreams()` ended a subscription (the server is shutting down).
 */
export type AbortKind = "client" | "source" | "stream" | "unsent" | "abandoned" | "shutdown";

const kinds = new WeakMap<object, AbortKind>();

/** A new abort reason of `kind`. */
export const abortReason = (kind: AbortKind): DOMException => {
  const reason = new DOMException("This operation was aborted", "AbortError");
  kinds.set(reason, kind);
  return reason;
};

/** The kind of a reason the core made, or `undefined` for any other value. */
export const abortKindOf = (reason: unknown): AbortKind | undefined =>
  typeof reason === "object" && reason !== null ? kinds.get(reason) : undefined;

/**
 * Why the core aborted each of its own signals, recorded on the signal itself. The reason object
 * alone cannot tell: a client's abort is forwarded with the client's own reason, which may be any
 * value, a reason the core made for another request included.
 */
const origins = new WeakMap<AbortSignal, AbortKind>();

/**
 * Listener-detachment callbacks for linked AbortControllers. They run at the same points as
 * `{ once, signal }` and before any of the controller's own abort listeners, but just before its
 * signal flips to aborted rather than just after. The listener counts on the incoming signal (the
 * Request's) match; the controller's signal has no hidden removal listener.
 */
const onAborts = new WeakMap<AbortController, () => void>();

/** Registers `detach` to run when `controller` aborts through `abortAs` or `forwardAbort`. */
export const onCoreAbort = (controller: AbortController, detach: () => void): void => {
  onAborts.set(controller, detach);
};

/**
 * Whether `controller` still follows its incoming signal (only for a controller that `onCoreAbort`
 * registered): true until `abortAs` or `forwardAbort` starts aborting it. An incoming abort that arrives after that (re-entrantly, from the detach or
 * from a listener on the controller's signal) is ignored, as `{ once, signal }` ignored it.
 */
export const isLinked = (controller: AbortController): boolean => onAborts.has(controller);

/**
 * Whether `controller` is aborted, or is being aborted: its origin is recorded before the detach
 * runs, so an abort that re-enters from the detach (or from any listener it triggers) changes
 * nothing, as it changed nothing once the signal was aborted.
 */
const abortStarted = (controller: AbortController): boolean =>
  controller.signal.aborted || origins.has(controller.signal);

/**
 * Detaches `controller` from its incoming signal before it aborts, with its origin already
 * recorded, as `{ once, signal }` did from the first abort listener. A throwing removal never stops
 * the abort; it is reported asynchronously, as EventTarget reports a throwing listener.
 */
const unlink = (controller: AbortController): void => {
  const detach = onAborts.get(controller);
  if (detach === undefined) {
    return;
  }
  onAborts.delete(controller);
  try {
    detach();
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
  }
};

/** Aborts `controller` with a new reason of `kind`, recording `kind` as its signal's origin. */
export const abortAs = (controller: AbortController, kind: AbortKind): void => {
  if (abortStarted(controller)) {
    return;
  }
  origins.set(controller.signal, kind);
  unlink(controller);
  controller.abort(abortReason(kind));
};

/**
 * Aborts `controller` because `incoming` aborted, with `incoming`'s own reason. Its origin is
 * `incoming`'s when the core aborted that one (a claim's signal linked to the core signal), else
 * `client`: the Request's signal, which the client aborted, with whatever reason it chose.
 */
export const forwardAbort = (controller: AbortController, incoming: AbortSignal): void => {
  if (abortStarted(controller)) {
    return;
  }
  origins.set(controller.signal, origins.get(incoming) ?? "client");
  unlink(controller);
  controller.abort(incoming.reason);
};

/**
 * Why `signal` was aborted: its recorded origin when the core aborted it, else the kind of its
 * reason (a signal the core did not make, such as graphql-js's own, aborted with a core reason).
 */
export const abortKindOfSignal = (signal: AbortSignal): AbortKind | undefined =>
  origins.get(signal) ?? abortKindOf(signal.reason);
