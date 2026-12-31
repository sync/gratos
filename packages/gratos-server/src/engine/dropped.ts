// What the engine drops from an incremental result. A failure that ends an object ends the
// unfinished @defer and @stream in it too, and the engine reports those as completed, with no
// error: a client would take them for whole. It does so on purpose (its LLP 0010), and its payloads
// do not tell a stream that was ended from one that was over, so the error is added in the step
// that ends them. That step is the engine's own, not its API: `test/upstreamFacts.test.ts` fails
// when it changes, and without it the payloads stay the engine's.
import type { IncrementalPayload as EnginePayload } from "@gqqql/execution";

type Completed = NonNullable<EnginePayload["completed"]>[number];
type EngineError = NonNullable<Completed["errors"]>[number];

/** Made for each entry: a result hook may change the one it reads. */
const droppedError = (): EngineError => ({
  message: "Not finished: a failure in the same object ended it.",
  extensions: { code: "DEFERRED_DROPPED" },
});

/** Stands for that error until `withDroppedError` reads the entry. */
const DROPPED = droppedError();

/** The engine's delivery of one result, with the step that ends what a failure reached. */
interface Delivery {
  pruneInvalidated: (failed: unknown, completed: Array<Completed>) => void;
}

const isDelivery = (value: unknown): value is Delivery =>
  typeof value === "object" &&
  value !== null &&
  "pruneInvalidated" in value &&
  typeof value.pruneInvalidated === "function";

/** Makes each @defer and @stream that a failure ends complete with an error. */
export const reportDropped = (payloads: AsyncIterableIterator<EnginePayload>): void => {
  const delivery: unknown = "delivery" in payloads ? payloads.delivery : undefined;
  if (!isDelivery(delivery)) {
    return;
  }
  const prune = delivery.pruneInvalidated;
  delivery.pruneInvalidated = (failed, completed) => {
    const dropped: Array<Completed> = [];
    prune.call(delivery, failed, dropped);
    for (const { id } of dropped) {
      completed.push({ id, errors: [DROPPED] });
    }
  };
};

/**
 * `entry` with that error once, and only when it has no other: a fragment that overlaps another
 * runs in several parts, and each one that is dropped adds it.
 */
export const withDroppedError = (entry: Completed): Completed => {
  const { errors } = entry;
  if (errors === undefined || !errors.includes(DROPPED)) {
    return entry;
  }
  const others = errors.filter((error) => error !== DROPPED);
  return { ...entry, errors: others.length === 0 ? [droppedError()] : others };
};
