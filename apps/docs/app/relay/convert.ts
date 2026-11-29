// From gratos-server's incremental format (multipart/mixed; deferSpec=20220824, graphql-js's
// legacyExecuteIncrementally) to the payloads Relay's network layer reads (docs/plan.html, "Facts
// checked for this plan": Relay reads neither incremental format).
//
// A part of the 2022 format is either the initial result ({ data, errors, hasNext }) or a
// subsequent one ({ incremental: [...], hasNext }), where each incremental entry is a deferred
// fragment ({ data, path, label }) or streamed items ({ items, path, label }, whose path ends at
// the first item's index). Relay wants flat payloads instead: one per deferred fragment and one
// per streamed item, each with its label and its own path ([...listPath, index]). Relay never
// reads hasNext: the operation ends when the Observable completes, so `hasNext: false` is
// returned as `done`, and the caller completes.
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

export const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isPath = (value: JsonValue | undefined): value is ReadonlyArray<string | number> =>
  Array.isArray(value) &&
  value.every((key: JsonValue) => typeof key === "string" || typeof key === "number");

/** The `errors` of a payload, checked: every one has a message. */
const errorsOf = (value: JsonValue | undefined): Array<PayloadError> | undefined => {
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

const objectOf = (value: JsonValue | undefined, what: string): JsonObject | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!isJsonObject(value)) {
    throw new TypeError(`A payload's ${what} is not an object.`);
  }
  return value;
};

/** A Relay payload: `data` (a deferred fragment's, or one streamed item) at `label` and `path`. */
const payloadOf = (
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

/** One incremental entry as Relay payloads: a deferred fragment, or one payload per item. */
const fromEntry = (entry: JsonValue): Array<GraphQLSingularResponse> => {
  if (!isJsonObject(entry) || !isPath(entry["path"])) {
    throw new TypeError("An incremental entry has no path.");
  }
  const path = entry["path"];
  const label = typeof entry["label"] === "string" ? entry["label"] : "";
  const errors = errorsOf(entry["errors"]);
  const extensions = objectOf(entry["extensions"], "extensions");
  const items = entry["items"];
  if (Array.isArray(items)) {
    const listPath = path.slice(0, -1);
    const first = path.at(-1);
    const start = typeof first === "number" ? first : 0;
    // The errors and extensions of a streamed chunk belong to the chunk: they go with its first
    // item, so Relay reports them once.
    return items.map((item: JsonValue, offset: number) =>
      offset === 0
        ? payloadOf(item, errors, extensions, { label, path: [...listPath, start] })
        : payloadOf(item, undefined, undefined, { label, path: [...listPath, start + offset] }),
    );
  }
  return [payloadOf(entry["data"], errors, extensions, { label, path: [...path] })];
};

export interface Converted {
  /** The Relay payloads the part holds, in order. */
  readonly payloads: Array<GraphQLSingularResponse>;
  /** True once the response has no more parts: the caller completes. */
  readonly done: boolean;
}

/** One part of the response (its parsed JSON) as Relay payloads, and whether it was the last. */
export const toRelayPayloads = (part: JsonValue): Converted => {
  if (!isJsonObject(part)) {
    throw new TypeError("A GraphQL response part is not an object.");
  }
  // A single result (application/graphql-response+json) has no hasNext: it is the only part.
  const done = part["hasNext"] !== true;
  const incremental = part["incremental"];
  if (Array.isArray(incremental)) {
    return { payloads: incremental.flatMap(fromEntry), done };
  }
  const errors = errorsOf(part["errors"]);
  if ("data" in part || errors !== undefined) {
    return {
      payloads: [payloadOf(part["data"], errors, objectOf(part["extensions"], "extensions"))],
      done,
    };
  }
  // The closing part of a response whose last payload came earlier: { hasNext: false }.
  return { payloads: [], done };
};
