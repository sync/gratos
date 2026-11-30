// How each slow resolver's work ended, recorded so the tests can see what a resolver sees when
// its request is aborted (docs/plan.html F5): `client` when its fiber was interrupted because
// the client left (HttpServerError.ClientAbort), `internal` when gratos-server's Effect layer
// stopped work the request no longer needed, `interrupt` for any other interrupt. The host
// records, and serves the log at /__probe, only when DOCS_PROBE=1 (the browser tests); without
// it the host runs on Probe.noop, which keeps nothing.
import { Cause, Context, Effect, Exit, Layer } from "effect";
import { HttpServerError } from "effect/http";

export type End = "success" | "failure" | "client" | "internal" | "interrupt";

export interface Ended {
  readonly field: string;
  readonly end: End;
  /** What the resolver ran on, when it says (Subscription.search: its query). */
  readonly detail?: string | undefined;
}

/** The Effect layer's own interrupt annotation (internal to gratos-server/effect). */
const REQUEST_ENDED = "gratos-server/effect/RequestEnded";

/** How `exit` ended, read from its interrupt annotations. */
export const endOf = (exit: Exit.Exit<unknown, unknown>): End => {
  if (Exit.isSuccess(exit)) {
    return "success";
  }
  const interrupts = exit.cause.reasons.filter(Cause.isInterruptReason);
  if (interrupts.length === 0) {
    return "failure";
  }
  if (interrupts.some((reason) => reason.annotations.has(HttpServerError.ClientAbort.key))) {
    return "client";
  }
  if (interrupts.some((reason) => reason.annotations.has(REQUEST_ENDED))) {
    return "internal";
  }
  return "interrupt";
};

export class Probe extends Context.Service<
  Probe,
  {
    readonly record: (ended: Ended) => Effect.Effect<void>;
    /** Every end recorded so far, oldest first. */
    readonly ends: () => ReadonlyArray<Ended>;
  }
>()("docs/services/Probe") {
  static readonly layer = Layer.sync(Probe)(() => {
    const ends: Array<Ended> = [];
    return {
      record: (ended) =>
        Effect.sync(() => {
          ends.push(ended);
        }),
      ends: () => [...ends],
    };
  });

  /** A Probe that records nothing: the host's, unless DOCS_PROBE=1. */
  static readonly noop = Layer.succeed(Probe)({
    record: () => Effect.void,
    ends: () => [],
  });
}

/** Records how `effect` ended under `field`. */
export const probed = <A, E, R>(
  field: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | Probe> =>
  Effect.onExit(effect, (exit) =>
    Effect.gen(function* () {
      const probe = yield* Probe;
      yield* probe.record({ field, end: endOf(exit) });
    }),
  );
