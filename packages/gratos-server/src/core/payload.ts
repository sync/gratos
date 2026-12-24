// The errors of a payload, wherever they sit (docs/plan.html M4b "Errors in streamed payloads",
// D2 "Errors in completed[]"): `onResult` receives an initial result, a subsequent incremental
// payload or a subscription event. A subsequent payload carries its errors in
// `incremental[].errors` (in both incremental formats), and, in graphql 17's own format
// (incrementalSpec=v0.2, `experimentalExecuteIncrementally`), the errors of a deferred fragment or
// stream that failed in `completed[].errors`, also in a payload that has `completed` and no
// `incremental`. A plugin that reads or rewrites errors goes through these helpers rather than
// `payload.errors` alone.
import type {
  CompletedEntry,
  GqlResult,
  GqlResultError,
  IncrementalEntry,
  IncrementalPayload,
} from "../engine/result.ts";

/**
 * True for a subsequent incremental payload: it has an `incremental` list, or, in graphql 17's
 * format, a `completed` one (a payload that only reports what finished, or failed).
 */
export const isIncrementalPayload = (payload: GqlResult): payload is IncrementalPayload =>
  ("incremental" in payload && Array.isArray(payload.incremental)) ||
  ("completed" in payload && Array.isArray(payload.completed));

/** True for a list (a result hook's replacement may hold anything in its fields). */
const isList = <T>(value: ReadonlyArray<T> | undefined): value is ReadonlyArray<T> =>
  Array.isArray(value);

/** The payload's incremental entries, or none when it has no such list. */
const incrementalOf = (payload: IncrementalPayload): ReadonlyArray<IncrementalEntry> =>
  isList(payload.incremental) ? payload.incremental : [];

/** The payload's completed entries, or none when it has no such list. */
const completedOf = (payload: IncrementalPayload): ReadonlyArray<CompletedEntry> =>
  isList(payload.completed) ? payload.completed : [];

/**
 * Every error of a payload: its own, then those of each incremental entry, then those of each
 * completed entry (a deferred fragment or stream that failed).
 */
export const payloadErrors = (payload: GqlResult): ReadonlyArray<GqlResultError> => {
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
  errors: ReadonlyArray<GqlResultError> | undefined,
  map: (error: GqlResultError) => GqlResultError,
): ReadonlyArray<GqlResultError> | undefined => {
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
const mapEntries = <E extends { readonly errors?: ReadonlyArray<GqlResultError> | undefined }>(
  entries: ReadonlyArray<E>,
  map: (error: GqlResultError) => GqlResultError,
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

/**
 * The payload with every error (its own, each incremental entry's and each completed entry's)
 * replaced by `map(error)`. Returns the same payload when `map` changed nothing, else a copy that
 * keeps every other field.
 */
export const mapPayloadErrors = (
  payload: IncrementalPayload,
  map: (error: GqlResultError) => GqlResultError,
): IncrementalPayload => {
  const errors = mapErrors(payload.errors, map);
  let result: IncrementalPayload =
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
};

/**
 * An error as it can go out. The engine's errors, and GqlErrors, know their JSON form; an object a
 * hook made (`{ ...error, message }`) may hold the `originalError`, or empty extensions.
 */
const sendable = (error: GqlResultError): GqlResultError => {
  if ("toJSON" in error) {
    return error;
  }
  const { originalError: _, extensions, ...sent } = error;
  return extensions === undefined || Object.keys(extensions).length === 0
    ? sent
    : { ...sent, extensions };
};

/** A payload a hook made, without what must never be sent to the client. */
export const sendablePayload = (payload: GqlResult): GqlResult =>
  mapPayloadErrors(payload, sendable);
