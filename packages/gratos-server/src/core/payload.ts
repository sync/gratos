// The errors of a payload, wherever they sit (docs/plan.html M4b "Errors in streamed payloads",
// D2 "Errors in completed[]"): `onResult` receives an initial result, a subsequent incremental
// payload or a subscription event. A subsequent payload carries its errors in
// `incremental[].errors` (in both incremental formats), and, in graphql 17's own format
// (incrementalSpec=v0.2, `experimentalExecuteIncrementally`), the errors of a deferred fragment or
// stream that failed in `completed[].errors`, also in a payload that has `completed` and no
// `incremental`. A plugin that reads or rewrites errors goes through these helpers rather than
// `payload.errors` alone.
import type {
  ExecutionResult,
  GraphQLError,
  IncrementalResult,
  LegacyIncrementalResult,
  SubsequentIncrementalExecutionResult,
} from "graphql";

/** One entry of `completed`: a deferred fragment or stream that finished, with its errors if it failed. */
type CompletedEntry = NonNullable<SubsequentIncrementalExecutionResult["completed"]>[number];

/** A subsequent incremental payload, as `onResult` receives it. */
export type IncrementalPayload = ExecutionResult & {
  readonly incremental?: ReadonlyArray<LegacyIncrementalResult | IncrementalResult>;
  readonly completed?: ReadonlyArray<CompletedEntry>;
};

/**
 * True for a subsequent incremental payload: it has an `incremental` list, or, in graphql 17's
 * format, a `completed` one (a payload that only reports what finished, or failed).
 */
export const isIncrementalPayload = (payload: ExecutionResult): payload is IncrementalPayload =>
  ("incremental" in payload && Array.isArray(payload.incremental)) ||
  ("completed" in payload && Array.isArray(payload.completed));

/** True for a list (a payload from a custom executor may hold anything in its fields). */
const isList = <T>(value: ReadonlyArray<T> | undefined): value is ReadonlyArray<T> =>
  Array.isArray(value);

/** The payload's incremental entries, or none when it has no such list. */
const incrementalOf = (
  payload: IncrementalPayload,
): ReadonlyArray<LegacyIncrementalResult | IncrementalResult> =>
  isList(payload.incremental) ? payload.incremental : [];

/** The payload's completed entries, or none when it has no such list. */
const completedOf = (payload: IncrementalPayload): ReadonlyArray<CompletedEntry> =>
  isList(payload.completed) ? payload.completed : [];

/**
 * Every error of a payload: its own, then those of each incremental entry, then those of each
 * completed entry (a deferred fragment or stream that failed).
 */
export const payloadErrors = (payload: ExecutionResult): ReadonlyArray<GraphQLError> => {
  const own = payload.errors ?? [];
  if (!isIncrementalPayload(payload)) {
    return own;
  }
  const errors = [...own];
  for (const entry of incrementalOf(payload)) {
    errors.push(...(entry.errors ?? []));
  }
  for (const entry of completedOf(payload)) {
    errors.push(...(entry.errors ?? []));
  }
  return errors;
};

const mapErrors = (
  errors: ReadonlyArray<GraphQLError> | undefined,
  map: (error: GraphQLError) => GraphQLError,
): ReadonlyArray<GraphQLError> | undefined => {
  if (errors === undefined) {
    return undefined;
  }
  let changed = false;
  const mapped = errors.map((error) => {
    const next = map(error);
    changed ||= next !== error;
    return next;
  });
  return changed ? mapped : errors;
};

/**
 * The entries with every error mapped, or `undefined` when `map` changed none (so the payload's
 * own list is kept).
 */
const mapEntries = <E extends { readonly errors?: ReadonlyArray<GraphQLError> | undefined }>(
  entries: ReadonlyArray<E>,
  map: (error: GraphQLError) => GraphQLError,
): ReadonlyArray<E> | undefined => {
  let changed = false;
  const mapped = entries.map((entry) => {
    const entryErrors = mapErrors(entry.errors, map);
    if (entryErrors === undefined || entryErrors === entry.errors) {
      return entry;
    }
    changed = true;
    return { ...entry, errors: entryErrors };
  });
  return changed ? mapped : undefined;
};

/** An error list whose errors may be any GraphQLError (a mapped error is no longer a subclass). */
type WidenedErrors<E> = E extends ReadonlyArray<GraphQLError> ? ReadonlyArray<GraphQLError> : E;

/** An entry of `incremental` or `completed` with its errors widened, every other field kept. */
type WidenedEntry<E> = {
  readonly [K in keyof E]: K extends "errors" ? WidenedErrors<E[K]> : E[K];
};

type WidenedEntries<I> = I extends ReadonlyArray<infer E> ? ReadonlyArray<WidenedEntry<E>> : I;

/**
 * What `mapPayloadErrors` returns for a payload `P`: every field of `P`, with its errors (its own,
 * each incremental entry's and each completed entry's) widened to GraphQLError, since `map` may
 * replace an error of a subclass with a plain GraphQLError.
 */
export type MappedPayload<P extends ExecutionResult> = {
  readonly [K in keyof P]: K extends "errors"
    ? WidenedErrors<P[K]>
    : K extends "incremental" | "completed"
      ? WidenedEntries<P[K]>
      : P[K];
};

/**
 * The payload with every error (its own, each incremental entry's and each completed entry's)
 * replaced by `map(error)`. Returns the same payload when `map` changed nothing, else a copy that
 * keeps every other field.
 */
export function mapPayloadErrors<P extends ExecutionResult>(
  payload: P,
  map: (error: GraphQLError) => GraphQLError,
): MappedPayload<P>;
export function mapPayloadErrors(
  payload: ExecutionResult,
  map: (error: GraphQLError) => GraphQLError,
): ExecutionResult {
  const errors = mapErrors(payload.errors, map);
  let result: ExecutionResult | IncrementalPayload =
    errors === undefined || errors === payload.errors ? payload : { ...payload, errors };
  if (isIncrementalPayload(payload)) {
    const incremental = mapEntries(incrementalOf(payload), map);
    if (incremental !== undefined) {
      result = { ...result, incremental };
    }
    const completed = mapEntries(completedOf(payload), map);
    if (completed !== undefined) {
      result = { ...result, completed };
    }
  }
  return result;
}
