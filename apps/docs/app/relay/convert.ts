// From gratos-server's 2022 incremental format (multipart/mixed; deferSpec=20220824, graphql-js's
// legacyExecuteIncrementally) to the payloads Relay's network layer reads (docs/plan.html, "Facts
// checked for this plan": Relay reads neither incremental format). The app asks for graphql 17's
// format and reads it with app/relay/convertV02.ts; this converter is the fallback, for a server
// that sends the 2022 one. Both share the helpers exported here.
//
// A part of the 2022 format is either the initial result ({ data, errors, hasNext }) or a
// subsequent one ({ incremental: [...], hasNext }), where each incremental entry is a deferred
// fragment ({ data, path, label }) or streamed items ({ items, path, label }, whose path ends at
// the first item's index). Relay wants flat payloads instead: one per deferred fragment and one
// per streamed item, each with its label and its own path ([...listPath, index]). Relay never
// reads hasNext: the operation ends when the Observable completes, so `hasNext: false` is
// returned as `done`, and the caller completes.
//
// A field error's path is absolute on the wire, but Relay reads an incremental payload's errors
// relative to that payload's data (its own path): an error at ["page", "readingTime"] in a
// fragment deferred at ["page"] must be at ["readingTime"], or Relay drops it. So each error is
// rebased onto its payload's path, and a streamed chunk's errors go to the item they belong to.
// A null item gets no payload, and its errors go to the caller only (streamedItems).
//
// A deferred fragment that failed (a non-null field's error reached the fragment) comes as an
// entry whose data is null. Relay rejects a payload that has errors and no data, which would end
// the operation, so it becomes a payload for the fragment's label and path whose data nulls the
// field each error names when every object above it is in the data the converter holds, or else
// the first object above it that the data lacks: Relay keeps those errors as field errors
// (failurePayload). This converter keeps nothing across parts, so a field that failed inside an
// object of the fragment nulls that object, the fragment's own field. And an entry whose data
// nulls an object above the field that failed (a non-null field's error stops at the nearest
// nullable one) is passed on as it is. Either way the object is unlinked from what a sibling
// fragment stored in it (docs/plan.html D2 findings); graphql 17's converter keeps the data so
// far, so it nulls only the failed field of an object a part has sent.
import type { GraphQLSingularResponse, PayloadError } from "relay-runtime";

/** A JSON value, as `JSON.parse` returns it. */
export type JsonValue = null | boolean | number | string | ReadonlyArray<JsonValue> | JsonObject;

/** A JSON object, as `JSON.parse` returns it. */
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/** What JSON.parse can return: null, a boolean, a number, a string, a list or an object. */
const isJsonValue = (value: unknown): value is JsonValue =>
  value === null || ["boolean", "number", "string", "object"].includes(typeof value);

/** Parses a JSON text. */
export const parseJson = (text: string): JsonValue => {
  const value: unknown = JSON.parse(text);
  if (!isJsonValue(value)) {
    throw new TypeError("Not a JSON value.");
  }
  return value;
};

/** A JSON list (Array.isArray alone would type it `any[]`). */
export const isJsonList = (value: JsonValue | undefined): value is ReadonlyArray<JsonValue> =>
  Array.isArray(value);

export const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The value of `object`'s own member `key`: never an inherited one (JSON.parse's objects inherit
 * Object.prototype, so a field aliased `constructor` would read its function).
 */
export const fieldOf = (object: JsonObject, key: string): JsonValue | undefined =>
  Object.hasOwn(object, key) ? object[key] : undefined;

export const isPath = (value: JsonValue | undefined): value is ReadonlyArray<string | number> =>
  Array.isArray(value) &&
  value.every((key: JsonValue) => typeof key === "string" || typeof key === "number");

/** The `errors` of a payload, checked: every one has a message. */
export const errorsOf = (value: JsonValue | undefined): Array<PayloadError> | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new TypeError("A payload's errors are not a list.");
  }
  return value.map((error: JsonValue): PayloadError => {
    if (!isJsonObject(error) || typeof error["message"] !== "string") {
      throw new TypeError("A payload's error has no message.");
    }
    const payloadError: PayloadError = { message: error["message"] };
    const path = error["path"];
    if (isPath(path)) {
      payloadError.path = [...path];
    }
    return Object.assign(payloadError, error, { message: error["message"] });
  });
};

export const objectOf = (value: JsonValue | undefined, what: string): JsonObject | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!isJsonObject(value)) {
    throw new TypeError(`A payload's ${what} is not an object.`);
  }
  return value;
};

/** A Relay payload: `data` (a deferred fragment's, or one streamed item) at `label` and `path`. */
export const payloadOf = (
  data: JsonValue | undefined,
  errors: Array<PayloadError> | undefined,
  extensions: JsonObject | undefined,
  at?: { readonly label: string; readonly path: Array<string | number> },
): GraphQLSingularResponse => {
  const payload: GraphQLSingularResponse = isJsonObject(data)
    ? { data: { ...data } }
    : { errors: errors ?? [] };
  if (errors !== undefined) {
    payload.errors = errors;
  }
  if (extensions !== undefined) {
    payload.extensions = { ...extensions };
  }
  if (at !== undefined) {
    payload.label = at.label;
    payload.path = at.path;
  }
  return payload;
};

/** `path` relative to `prefix`, or undefined when it is not below `prefix`. */
export const below = (
  path: ReadonlyArray<string | number>,
  prefix: ReadonlyArray<string | number>,
): Array<string | number> | undefined =>
  path.length >= prefix.length && prefix.every((key, index) => path[index] === key)
    ? path.slice(prefix.length)
    : undefined;

/** `error` with its path relative to `prefix`; unchanged when its path is not below it. */
export const rebased = (
  error: PayloadError,
  prefix: ReadonlyArray<string | number>,
): PayloadError => {
  const relative = error.path === undefined ? undefined : below(error.path, prefix);
  return relative === undefined ? error : { ...error, path: relative };
};

/**
 * `tree` with null at `path`, or at the first object or list on the way that `tree` lacks (or holds
 * as null), copying each object and list on the way (the data given to Relay already, or kept for
 * later parts, never changes). It never makes an object: one made would lack what Relay needs
 * (an abstract type's __typename, a record's id). A list index the tree lacks ends the way there:
 * the list's field is null instead.
 */
const nulledAt = (tree: JsonValue, path: ReadonlyArray<string | number>): JsonValue => {
  const [key, ...rest] = path;
  /** What goes at `key`: the child with null below it while it is an object or a list, else null. */
  const at = (child: JsonValue | undefined): JsonValue =>
    rest.length > 0 && (isJsonObject(child) || isJsonList(child)) ? nulledAt(child, rest) : null;
  if (key === undefined) {
    return null;
  }
  if (typeof key === "number") {
    const item = isJsonList(tree) ? tree[key] : undefined;
    return isJsonList(tree) && item !== undefined ? tree.with(key, at(item)) : null;
  }
  return isJsonObject(tree) ? { ...tree, [key]: at(fieldOf(tree, key)) } : null;
};

/**
 * The Relay payload of a deferred fragment that failed, at its `label` and `path`. Relay rejects a
 * payload that has errors and no data (it ends the operation, before it applies the rest of the
 * response), so the payload has data: what arrived of the fragment (`data`, when it is an object),
 * with the field each error names (its path below `path`) set to null when every object above it
 * is in `data`, each one kept. Nulling an object above it instead would unlink the object from its
 * parent in Relay's store, and with it what a sibling fragment stored there. When an object above
 * it is not in `data`, the first one missing is set to null instead: making it would give Relay an
 * object without what it needs (an abstract type's __typename), on which it ends the operation.
 * Relay then keeps each error, rebased onto `path`, as a field error on the field it nulls, which a
 * component reads with @catch or @throwOnFieldError.
 */
export const failurePayload = (
  at: { readonly label: string; readonly path: ReadonlyArray<string | number> },
  data: JsonValue | undefined,
  errors: ReadonlyArray<PayloadError>,
  extensions?: JsonObject,
): GraphQLSingularResponse => {
  let nulled: JsonObject = isJsonObject(data) ? data : {};
  for (const error of errors) {
    const relative = error.path === undefined ? undefined : below(error.path, at.path);
    if (typeof relative?.[0] === "string") {
      const next = nulledAt(nulled, relative);
      if (isJsonObject(next)) {
        nulled = next;
      }
    }
  }
  return payloadOf(
    nulled,
    errors.map((error) => rebased(error, at.path)),
    extensions,
    { label: at.label, path: [...at.path] },
  );
};

/**
 * Streamed items (`items`, from index `start` of the list at `at.path`) as Relay payloads, one per
 * item at [...at.path, index], each error rebased onto the item it belongs to. An error that
 * belongs to no item of the chunk stays with the first one, unchanged, so Relay reports it once;
 * so do the chunk's extensions. A null item (graphql-js nulls a nullable item whose non-null field
 * failed, and streams the next) gets no payload: Relay's stream path links a record at an item's
 * index and has no way to store a null there, and a payload with errors and no data would end the
 * operation. The later items keep their own indexes, so the null's index stays empty, and its
 * errors are a failure, for the caller (Converted.failures).
 */
export const streamedItems = (
  at: { readonly label: string; readonly path: ReadonlyArray<string | number> },
  start: number,
  items: ReadonlyArray<JsonValue>,
  errors: ReadonlyArray<PayloadError>,
  extensions: JsonObject | undefined,
): Payloads => {
  const errorsByItem = items.map((): Array<PayloadError> => []);
  for (const error of errors) {
    const index = error.path === undefined ? undefined : below(error.path, at.path)?.[0];
    const own = typeof index === "number" ? errorsByItem[index - start] : undefined;
    if (typeof index === "number" && own !== undefined) {
      own.push(error);
    } else {
      errorsByItem[0]?.push(error);
    }
  }
  const payloads: Array<GraphQLSingularResponse> = [];
  const failures: Array<Failure> = [];
  for (const [offset, item] of items.entries()) {
    const path = [...at.path, start + offset];
    const own = errorsByItem[offset] ?? [];
    if (item === null) {
      if (own.length > 0) {
        failures.push({ label: at.label, path, errors: own });
      }
      continue;
    }
    payloads.push(
      payloadOf(
        item,
        own.length === 0 ? undefined : own.map((error) => rebased(error, path)),
        payloads.length === 0 ? extensions : undefined,
        { label: at.label, path },
      ),
    );
  }
  return { payloads, failures };
};

/**
 * One incremental entry as Relay payloads (a deferred fragment, or one payload per item), and the
 * null items it holds (see streamedItems).
 */
const fromEntry = (entry: JsonValue): Payloads => {
  if (!isJsonObject(entry) || !isPath(entry["path"])) {
    throw new TypeError("An incremental entry has no path.");
  }
  const path = entry["path"];
  const label = typeof entry["label"] === "string" ? entry["label"] : "";
  const errors = errorsOf(entry["errors"]);
  const extensions = objectOf(entry["extensions"], "extensions");
  const items = entry["items"];
  if (Array.isArray(items)) {
    // The path ends at the first item's index.
    const first = path.at(-1);
    return streamedItems(
      { label, path: path.slice(0, -1) },
      typeof first === "number" ? first : 0,
      items,
      errors ?? [],
      extensions,
    );
  }
  if (entry["data"] === null && errors !== undefined) {
    // A fragment that failed: Relay must still get data (see failurePayload).
    return {
      payloads: [failurePayload({ label, path }, undefined, errors, extensions)],
      failures: [],
    };
  }
  return {
    payloads: [
      payloadOf(
        entry["data"],
        errors?.map((error) => rebased(error, path)),
        extensions,
        { label, path: [...path] },
      ),
    ],
    failures: [],
  };
};

/** The Relay payloads of an incremental entry, and its null items (see streamedItems). */
export interface Payloads {
  readonly payloads: Array<GraphQLSingularResponse>;
  readonly failures: Array<Failure>;
}

/** A deferred fragment or a stream that failed, as the server reported it. */
export interface Failure {
  readonly label: string;
  readonly path: ReadonlyArray<string | number>;
  readonly errors: ReadonlyArray<PayloadError>;
}

export interface Converted {
  /** The Relay payloads the part holds, in order: every patch first, then each failure. */
  readonly payloads: Array<GraphQLSingularResponse>;
  /**
   * What failed in the part, for the app to log. A failed deferred fragment is also in
   * `payloads` (its errors as field errors); a failed stream has no field Relay can hold its
   * errors on, so it is only here: its list keeps the items that arrived. So is a null streamed
   * item, at its own path, with the errors that nulled it.
   */
  readonly failures: ReadonlyArray<Failure>;
  /** True once the response has no more parts: the caller completes. */
  readonly done: boolean;
}

/** Converts one part of a response (its parsed JSON); a converter may keep state across parts. */
export type Converter = (part: JsonValue) => Converted;

/** One part of the response (its parsed JSON) as Relay payloads, and whether it was the last. */
export const toRelayPayloads = (part: JsonValue): Converted => {
  if (!isJsonObject(part)) {
    throw new TypeError("A GraphQL response part is not an object.");
  }
  // A single result (application/graphql-response+json) has no hasNext: it is the only part.
  const done = part["hasNext"] !== true;
  const incremental = part["incremental"];
  if (isJsonList(incremental)) {
    const failures: Array<Failure> = [];
    const patches: Array<GraphQLSingularResponse> = [];
    const failed: Array<GraphQLSingularResponse> = [];
    for (const entry of incremental) {
      const { payloads, failures: nullItems } = fromEntry(entry);
      failures.push(...nullItems);
      const errors =
        isJsonObject(entry) && entry["data"] === null ? errorsOf(entry["errors"]) : undefined;
      if (isJsonObject(entry) && errors !== undefined && isPath(entry["path"])) {
        failed.push(...payloads);
        const label = entry["label"];
        failures.push({
          label: typeof label === "string" ? label : "",
          path: [...entry["path"]],
          errors,
        });
      } else {
        patches.push(...payloads);
      }
    }
    // Every patch of the part first, then the failures (see failurePayload).
    return { payloads: [...patches, ...failed], failures, done };
  }
  const errors = errorsOf(part["errors"]);
  if ("data" in part || errors !== undefined) {
    return {
      payloads: [payloadOf(part["data"], errors, objectOf(part["extensions"], "extensions"))],
      failures: [],
      done,
    };
  }
  // The closing part of a response whose last payload came earlier: { hasNext: false }.
  return { payloads: [], failures: [], done };
};
