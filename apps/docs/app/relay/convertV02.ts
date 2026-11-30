// From graphql 17's incremental format (multipart/mixed; incrementalSpec=v0.2, graphql-js's
// experimentalExecuteIncrementally) to the payloads Relay's network layer reads, modelled on
// robrichard/defer-relay-example (docs/plan.html D2). The app asks for this format; the 2022 one
// (app/relay/convert.ts) is the fallback.
//
// The format announces each deferred fragment and each stream once, in `pending: [{ id, path,
// label }]`, then sends their data by id (`incremental: [{ id, data, subPath? }]` for a fragment,
// `incremental: [{ id, items }]` for a stream) and says when each one is done
// (`completed: [{ id, errors? }]`). A field selected both deferred and not is sent once, where
// the initial payload has it: Relay reads a deferred payload that lacks it only with
// `deferDeduplicatedFields: true` on the environment (app/relay/environment.ts).
//
// Relay wants flat payloads instead, each with its label and path, as in the 2022 converter. So
// the converter keeps the response's data as it grows (the initial data, each fragment's data
// merged at its path and subPath, each streamed item appended to its list), and:
// - each streamed item is a payload at once, at [...listPath, index];
// - a deferred fragment is one payload once it is completed (its data may arrive in several
//   entries, under its own id or a deeper one's), holding the data at its path so far, with the
//   field errors below that path rebased onto it;
// - a fragment that failed (`completed[].errors`, maybe in a part with no `incremental`) is a
//   payload too, with data, so Relay keeps going (see failurePayload); it comes after every patch
//   of the part, because Relay rejects a payload with errors and no data before it applies the
//   rest of what it was given;
// - a stream that failed has no field Relay can hold its errors on: its list keeps the items that
//   arrived, and the failure is reported to the caller (Converted.failures) only.
// Relay never reads hasNext: `hasNext: false` is returned as `done`, and the caller completes.
import type { GraphQLSingularResponse, PayloadError } from "relay-runtime";

import {
  below,
  errorsOf,
  failurePayload,
  isJsonList,
  isJsonObject,
  isPath,
  objectOf,
  payloadOf,
  rebased,
} from "./convert.ts";
import type { Converted, Converter, Failure, JsonObject, JsonValue } from "./convert.ts";

type Path = ReadonlyArray<string | number>;

/** A deferred fragment or a stream the server announced, by its id. */
interface Pending {
  readonly path: Path;
  readonly label: string;
}

/** The value at `path` in `tree`, or undefined when there is none. */
const valueAt = (tree: JsonValue | undefined, path: Path): JsonValue | undefined => {
  let value = tree;
  for (const key of path) {
    if (typeof key === "number" && isJsonList(value)) {
      value = value[key];
    } else if (typeof key === "string" && isJsonObject(value)) {
      value = value[key];
    } else {
      return undefined;
    }
  }
  return value;
};

/** `target` with `source` merged in: objects key by key, anything else replaced. */
const merged = (target: JsonValue | undefined, source: JsonValue): JsonValue => {
  if (!isJsonObject(target) || !isJsonObject(source)) {
    return source;
  }
  return Object.fromEntries([
    ...Object.entries(target),
    ...Object.entries(source).map(([key, value]): [string, JsonValue] => [
      key,
      merged(target[key], value),
    ]),
  ]);
};

/**
 * `tree` with the value at `path` replaced by `update(value)`, copying each object and list on the
 * way (the payloads already given to Relay share the rest, and never change). Undefined when the
 * path leads nowhere.
 */
const updatedAt = (
  tree: JsonValue,
  path: Path,
  update: (value: JsonValue | undefined) => JsonValue,
): JsonValue | undefined => {
  const [key, ...rest] = path;
  if (key === undefined) {
    return update(tree);
  }
  if (typeof key === "number" && isJsonList(tree)) {
    const child = tree[key];
    if (child === undefined) {
      return undefined;
    }
    const next = rest.length === 0 ? update(child) : updatedAt(child, rest, update);
    return next === undefined ? undefined : tree.with(key, next);
  }
  if (typeof key === "string" && isJsonObject(tree)) {
    // A key the data does not have yet is made (a subPath into a fragment's own data).
    const child = tree[key];
    const next = rest.length === 0 ? update(child) : updatedAt(child ?? {}, rest, update);
    return next === undefined ? undefined : { ...tree, [key]: next };
  }
  return undefined;
};

/**
 * A converter for one response in graphql 17's format: it keeps the response's state (what is
 * pending, the data so far, the field errors so far) across its parts, so each response gets its
 * own.
 */
export const createConverter = (): Converter => {
  const pending = new Map<string, Pending>();
  let tree: JsonValue = {};
  /** The field errors of every deferred entry so far, with their absolute paths. */
  const fieldErrors: Array<PayloadError> = [];

  const pendingOf = (id: JsonValue | undefined): Pending => {
    const found = typeof id === "string" ? pending.get(id) : undefined;
    if (found === undefined) {
      throw new TypeError(`An incremental entry names an id that is not pending: ${String(id)}.`);
    }
    return found;
  };

  const announce = (entries: JsonValue | undefined): void => {
    if (entries === undefined) {
      return;
    }
    if (!isJsonList(entries)) {
      throw new TypeError("A part's pending is not a list.");
    }
    for (const entry of entries) {
      if (!isJsonObject(entry) || typeof entry["id"] !== "string" || !isPath(entry["path"])) {
        throw new TypeError("A pending entry has no id or no path.");
      }
      const label = entry["label"];
      pending.set(entry["id"], {
        path: [...entry["path"]],
        label: typeof label === "string" ? label : "",
      });
    }
  };

  /** The field errors below `path`, with their absolute paths (each payload rebases them once). */
  const errorsBelow = (path: Path): Array<PayloadError> =>
    fieldErrors.filter(
      (error) => error.path !== undefined && below(error.path, path) !== undefined,
    );

  /** Streamed items as payloads, one per item, each error on the item it belongs to. */
  const itemPayloads = (
    at: Pending,
    items: ReadonlyArray<JsonValue>,
    errors: ReadonlyArray<PayloadError>,
    extensions: JsonObject | undefined,
  ): Array<GraphQLSingularResponse> => {
    const list = valueAt(tree, at.path);
    const start = isJsonList(list) ? list.length : 0;
    const next = updatedAt(tree, at.path, (value) => [
      ...(isJsonList(value) ? value : []),
      ...items,
    ]);
    if (next !== undefined) {
      tree = next;
    }
    // As in the 2022 converter: an error that belongs to no item of the chunk stays with the
    // first one, unchanged, so Relay reports it once; so do the chunk's extensions.
    const errorsByItem = items.map((): Array<PayloadError> => []);
    for (const error of errors) {
      const index = error.path === undefined ? undefined : below(error.path, at.path)?.[0];
      const own = typeof index === "number" ? errorsByItem[index - start] : undefined;
      if (typeof index === "number" && own !== undefined) {
        own.push(rebased(error, [...at.path, index]));
      } else {
        errorsByItem[0]?.push(error);
      }
    }
    return items.map((item, offset) => {
      const own = errorsByItem[offset] ?? [];
      return payloadOf(
        item,
        own.length === 0 ? undefined : own,
        offset === 0 ? extensions : undefined,
        {
          label: at.label,
          path: [...at.path, start + offset],
        },
      );
    });
  };

  const initial = (part: JsonObject): Converted => {
    const data = part["data"];
    if (data !== undefined) {
      tree = data;
    }
    announce(part["pending"]);
    return {
      payloads: [
        payloadOf(data, errorsOf(part["errors"]), objectOf(part["extensions"], "extensions")),
      ],
      failures: [],
      done: part["hasNext"] !== true,
    };
  };

  const subsequent = (part: JsonObject): Converted => {
    announce(part["pending"]);
    const patches: Array<GraphQLSingularResponse> = [];
    const failed: Array<GraphQLSingularResponse> = [];
    const failures: Array<Failure> = [];
    const incremental = part["incremental"] ?? [];
    if (!isJsonList(incremental)) {
      throw new TypeError("A part's incremental is not a list.");
    }
    for (const entry of incremental) {
      if (!isJsonObject(entry)) {
        throw new TypeError("An incremental entry is not an object.");
      }
      const at = pendingOf(entry["id"]);
      const errors = errorsOf(entry["errors"]) ?? [];
      const items = entry["items"];
      if (isJsonList(items)) {
        patches.push(
          ...itemPayloads(at, items, errors, objectOf(entry["extensions"], "extensions")),
        );
        continue;
      }
      const subPath = entry["subPath"];
      const path = isPath(subPath) ? [...at.path, ...subPath] : at.path;
      const data = entry["data"];
      if (data !== undefined) {
        const next = updatedAt(tree, path, (value) => merged(value, data));
        if (next !== undefined) {
          tree = next;
        }
      }
      fieldErrors.push(...errors);
    }
    const completed = part["completed"] ?? [];
    if (!isJsonList(completed)) {
      throw new TypeError("A part's completed is not a list.");
    }
    for (const entry of completed) {
      if (!isJsonObject(entry)) {
        throw new TypeError("A completed entry is not an object.");
      }
      const id = entry["id"];
      const at = pendingOf(id);
      if (typeof id === "string") {
        pending.delete(id);
      }
      const value = valueAt(tree, at.path);
      const errors = errorsOf(entry["errors"]);
      if (errors !== undefined) {
        failures.push({ label: at.label, path: at.path, errors });
        // A stream's errors have no field to sit on; a fragment's are field errors (see above).
        if (!isJsonList(value)) {
          failed.push(failurePayload(at, value, [...errors, ...errorsBelow(at.path)]));
        }
      } else if (isJsonObject(value)) {
        // A completed stream needs nothing more; a fragment whose parent is null has no data.
        const own = errorsBelow(at.path).map((error) => rebased(error, at.path));
        patches.push(
          payloadOf(value, own.length === 0 ? undefined : own, undefined, {
            label: at.label,
            path: [...at.path],
          }),
        );
      }
    }
    const payloads = [...patches, ...failed];
    // The part's own extensions go with its first payload. Its own errors (the server's last
    // payload when a source failed, or when the response ended early) have no data: Relay ends
    // the operation on them, which is what they mean.
    const extensions = objectOf(part["extensions"], "extensions");
    const ownErrors = errorsOf(part["errors"]);
    if (ownErrors !== undefined) {
      payloads.push(payloadOf(undefined, ownErrors, extensions));
    } else if (extensions !== undefined && payloads[0] !== undefined) {
      payloads[0] = { ...payloads[0], extensions: { ...payloads[0].extensions, ...extensions } };
    }
    return { payloads, failures, done: part["hasNext"] !== true };
  };

  let started = false;
  return (part) => {
    if (!isJsonObject(part)) {
      throw new TypeError("A GraphQL response part is not an object.");
    }
    if (!started) {
      started = true;
      return initial(part);
    }
    return subsequent(part);
  };
};
