// Relay's own payloads (docs/plan.html R1, `multipart/mixed; incrementalSpec=relay`): graphql 17's
// incremental format (`pending`, `incremental` with `id`, `completed`), converted after the result
// hooks into the flat payloads Relay's network layer reads, so a Relay client needs no converter.
// The rules are those of apps/docs/app/relay/convertV02.ts, the docs app's converter (its tests
// compare the two):
// - each part becomes one array of payloads, which Relay applies as one batch;
// - the initial payload keeps its data, errors and extensions, without `pending` and `hasNext`;
// - each streamed item is a payload at once, at [...listPath, index], except a null one (Relay
//   cannot store a null there), whose errors are a failure;
// - a deferred fragment is one payload once it is completed (its data may arrive in several
//   entries), holding the data at its path so far: its whole selection, since graphql 17 sends a
//   field two fragments share before or with each one's completion, so Relay reads it without
//   `deferDeduplicatedFields`;
// - a payload carries, rebased onto its path, every field error under that path from every part
//   so far: Relay clears a stored error when a payload replays the field's null without it;
// - a fragment that failed (`completed[].errors`) is a payload too, with data, so Relay keeps
//   going: the field each error names is nulled; it comes after every patch of its part, because
//   Relay checks a batch whole and drops it for one payload with errors and no data;
// - every failure (a failed fragment, a failed stream, a null item) goes last in its part, in a
//   payload Relay skips: `{ data: null, extensions: {}, failures }` (`failures`, like `hasNext`,
//   is a member Relay ignores and no result hook writes);
// - a part's own errors (a failed source, a response that ended early) are `{ errors }`, which
//   ends the operation in Relay with the server's message;
// - the last payload of the response has `hasNext: false`, a skipped one when the last part
//   becomes nothing, so a reader can tell the end from a cut connection.
//
// The converter keeps only what a still-pending fragment can replay: each one keeps the data at
// its path so far and the field errors under it, and drops them when it completes. A stream keeps
// a count (its next index), so its items are kept only by a pending fragment that encloses them
// or lies inside one. Entries are found by path through a trie, so a part costs what it touches.
import type { ExecutionResult } from "graphql";

import type { JsonObject, JsonValue } from "./types.ts";

type Key = string | number;
type Path = ReadonlyArray<Key>;
type List = ReadonlyArray<JsonValue>;

/** A field error as it goes out: GraphQLError's JSON form. */
interface WireError {
  message: string;
  path?: Path;
  locations?: JsonValue;
  extensions?: JsonValue;
}

/** A deferred fragment or a stream that failed, or a null streamed item, and its errors. */
interface Failure {
  readonly label: string;
  readonly path: Path;
  readonly errors: ReadonlyArray<WireError>;
}

/** One of the payloads a part becomes (a GraphQLSingularResponse, as Relay types it). */
export interface RelayPayload {
  data?: JsonValue;
  errors?: ReadonlyArray<WireError>;
  extensions?: JsonValue;
  label?: string;
  path?: Path;
  /** False on the response's last payload. Relay ignores it. */
  hasNext?: boolean;
  /** On a payload Relay skips: what failed in the part. Relay ignores it. */
  failures?: ReadonlyArray<Failure>;
}

/** A fragment or a stream that graphql announced in `pending`, by its id. */
interface Entry {
  readonly path: Path;
  readonly label: string;
  /** Known once the value at its path is (a list is a stream's), or once its entries arrive. */
  kind: "fragment" | "stream" | undefined;
  /** A stream's next item index. */
  count: number;
  /** A fragment's data at its path so far: what its payload replays. */
  data: JsonValue | undefined;
  /** The extensions of the fragment's own entries, merged. */
  extensions: JsonObject | undefined;
  /** The field errors under a fragment's path so far, by path from it (their own paths absolute). */
  readonly errors: ErrorNode;
}

/** A field error, numbered in the order the response gave it. */
interface Kept {
  readonly order: number;
  readonly error: WireError;
}

/** Field errors by path: those at a node, and its children. */
interface ErrorNode {
  readonly here: Array<Kept>;
  readonly children: Map<Key, ErrorNode>;
}

const errorNode = (): ErrorNode => ({ here: [], children: new Map() });

/** Keeps `kept` at `relative`, a path from `root`. */
const addError = (root: ErrorNode, relative: Path, kept: Kept): void => {
  let current = root;
  for (const key of relative) {
    let child = current.children.get(key);
    if (child === undefined) {
      child = errorNode();
      current.children.set(key, child);
    }
    current = child;
  }
  current.here.push(kept);
};

/** The errors kept at `relative` and under it, in the order the response gave them. */
const keptUnder = (root: ErrorNode, relative: Path): Array<Kept> => {
  let current: ErrorNode | undefined = root;
  for (const key of relative) {
    current = current.children.get(key);
    if (current === undefined) {
      return [];
    }
  }
  const found: Array<Kept> = [];
  const stack = [current];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    for (const kept of next.here) {
      found.push(kept);
    }
    for (const child of next.children.values()) {
      stack.push(child);
    }
  }
  return found.toSorted((a, b) => a.order - b.order);
};

/** How many errors a node and its children keep. */
const countOf = (root: ErrorNode): number => {
  let total = 0;
  const stack = [root];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    total += next.here.length;
    for (const child of next.children.values()) {
      stack.push(child);
    }
  }
  return total;
};

/** A conversion that cannot go on (an id that was never announced, a malformed part). */
export class RelayConversionError extends Error {
  override readonly name = "RelayConversionError";
}

/**
 * A value of a result as JSON: graphql's data is JSON once serialized (a custom scalar's value is
 * serialized whole, as a leaf), so a value is read as one at the boundary, as JSON.parse would
 * give it.
 */
const isJsonValue = (value: unknown): value is JsonValue =>
  value === null || ["boolean", "number", "string", "object"].includes(typeof value);

/** A plain object: an object literal's, or graphql's result objects (null prototype). */
const isObject = (value: JsonValue | undefined): value is JsonObject => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isList = (value: JsonValue | undefined): value is List => Array.isArray(value);

/**
 * The value of `object`'s own member `key`: never an inherited one (a field aliased `constructor`
 * on an object the converter made reads its own value, or none).
 */
const fieldOf = (object: JsonObject, key: string): JsonValue | undefined =>
  Object.hasOwn(object, key) ? object[key] : undefined;

const isPath = (value: JsonValue | undefined): value is Path =>
  isList(value) && value.every((key) => typeof key === "string" || typeof key === "number");

/** The member `name` of `value`, as JSON.stringify reads it: own and enumerable, a getter's value included. */
const memberOf = (value: unknown, name: string): JsonValue | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  // An own, enumerable member, as JSON.stringify reads it: a getter (a result hook's) included.
  const descriptor = Object.getOwnPropertyDescriptor(value, name);
  if (descriptor?.enumerable !== true) {
    return undefined;
  }
  const member: unknown =
    descriptor.get === undefined ? descriptor.value : descriptor.get.call(value);
  return isJsonValue(member) ? member : undefined;
};

const hasToJSON = (value: unknown): value is { toJSON: () => JsonValue } =>
  typeof value === "object" &&
  value !== null &&
  "toJSON" in value &&
  typeof value.toJSON === "function";

/** An error in its JSON form (a GraphQLError's `toJSON()`, so its message is kept). */
const formatted = (error: unknown): WireError => {
  const json: unknown = hasToJSON(error) ? error.toJSON() : error;
  const message = memberOf(json, "message");
  const wire: WireError = {
    message: typeof message === "string" ? message : String(message ?? json),
  };
  const locations = memberOf(json, "locations");
  if (locations !== undefined) {
    wire.locations = locations;
  }
  const path = memberOf(json, "path");
  if (isPath(path)) {
    wire.path = path;
  }
  const extensions = memberOf(json, "extensions");
  if (extensions !== undefined) {
    wire.extensions = extensions;
  }
  return wire;
};

const formattedAll = (errors: unknown): Array<WireError> =>
  Array.isArray(errors) ? errors.map((error: unknown) => formatted(error)) : [];

/** `path` relative to `prefix`, or undefined when it is not below `prefix`. */
const below = (path: Path, prefix: Path): Array<Key> | undefined =>
  path.length >= prefix.length && prefix.every((key, index) => path[index] === key)
    ? path.slice(prefix.length)
    : undefined;

/** `error` with its path relative to `prefix`; unchanged when its path is not below it. */
const rebased = (error: WireError, prefix: Path): WireError => {
  const relative = error.path === undefined ? undefined : below(error.path, prefix);
  return relative === undefined ? error : { ...error, path: relative };
};

/** The value at `path` in `tree`, or undefined when there is none. */
const valueAt = (tree: JsonValue | undefined, path: Path): JsonValue | undefined => {
  let value = tree;
  for (const key of path) {
    if (typeof key === "number" && isList(value)) {
      value = value[key];
    } else if (typeof key === "string" && isObject(value)) {
      value = fieldOf(value, key);
    } else {
      return undefined;
    }
  }
  return value;
};

/** `target` with `source` merged in: plain objects key by key, anything else replaced. */
const merged = (target: JsonValue | undefined, source: JsonValue): JsonValue => {
  if (!isObject(target) || !isObject(source)) {
    return source;
  }
  return Object.fromEntries([
    ...Object.entries(target),
    ...Object.entries(source).map(([key, value]): [string, JsonValue] => [
      key,
      merged(fieldOf(target, key), value),
    ]),
  ]);
};

/**
 * `tree` with null at `path`, or at the first object or list on the way that `tree` lacks (or holds
 * as null), copying each object and list on the way. It never makes an object: one made would lack
 * what Relay needs (an abstract type's __typename, a record's id).
 */
const nulledAt = (tree: JsonValue, path: Path): JsonValue => {
  const [key, ...rest] = path;
  const at = (child: JsonValue | undefined): JsonValue =>
    child !== undefined && rest.length > 0 && (isObject(child) || isList(child))
      ? nulledAt(child, rest)
      : null;
  if (key === undefined) {
    return null;
  }
  if (typeof key === "number") {
    const item = isList(tree) ? tree[key] : undefined;
    return isList(tree) && item !== undefined ? tree.with(key, at(item)) : null;
  }
  return isObject(tree) ? { ...tree, [key]: at(fieldOf(tree, key)) } : null;
};

/** A payload: `data` (a fragment's, or one streamed item) at `label` and `path`. */
const payloadOf = (
  data: JsonValue | undefined,
  errors: ReadonlyArray<WireError> | undefined,
  extensions: JsonValue | undefined,
  at?: { readonly label: string; readonly path: Path },
): RelayPayload => {
  const payload: RelayPayload = isObject(data) ? { data } : { errors: errors ?? [] };
  if (errors !== undefined) {
    payload.errors = errors;
  }
  if (extensions !== undefined) {
    payload.extensions = extensions;
  }
  if (at !== undefined) {
    payload.label = at.label;
    payload.path = [...at.path];
  }
  return payload;
};

/**
 * The payload of a deferred fragment that failed: what arrived of it, with the field each error
 * names set to null when every object above it is there (else the first one missing), and the
 * errors rebased onto its path. Relay keeps them as field errors (see convertV02.ts).
 */
const failurePayload = (
  at: { readonly label: string; readonly path: Path },
  data: JsonValue | undefined,
  errors: ReadonlyArray<WireError>,
  /** The field errors of earlier parts: replayed, their fields already null in `data`. */
  earlier: ReadonlyArray<WireError>,
  extensions: JsonValue | undefined,
): RelayPayload => {
  let nulled: JsonObject = isObject(data) ? data : {};
  // Only the completion's own errors null a field: each copies the way to it, so nulling the
  // earlier ones again (already null) would cost a copy each, the square of a long list's.
  for (const error of errors) {
    const relative = error.path === undefined ? undefined : below(error.path, at.path);
    if (typeof relative?.[0] === "string") {
      const next = nulledAt(nulled, relative);
      if (isObject(next)) {
        nulled = next;
      }
    }
  }
  const replayed: Array<WireError> = [];
  for (const error of [errors, earlier].flat()) {
    replayed.push(rebased(error, at.path));
  }
  return payloadOf(nulled, replayed, extensions, at);
};

/** How many values a tree holds (the converter's tests check that what it keeps is bounded). */
const sizeOf = (node: JsonValue | undefined): number => {
  if (isList(node)) {
    return node.reduce<number>((total, item) => total + sizeOf(item), 1);
  }
  if (isObject(node)) {
    return Object.values(node).reduce<number>((total, value) => total + sizeOf(value), 1);
  }
  return node === undefined ? 0 : 1;
};

/** Converts each part of one response; `hasNext` is false on its last part. */
export interface RelayConverter {
  /**
   * The payloads `part` becomes: none for a part Relay needs nothing from, unless it is the last.
   * They share lists the converter keeps and changes on later parts: serialize them before the
   * next call (the multipart encoder does, at once).
   */
  readonly convert: (part: ExecutionResult, hasNext: boolean) => Array<RelayPayload>;
  /**
   * How many values and errors the converter keeps. A subtree two pending fragments share counts
   * for each, so it errs high.
   */
  readonly retained: () => number;
}

/** A node of the trie of pending paths: the entries announced at its path, and its children. */
interface Node {
  readonly entries: Set<Entry>;
  readonly children: Map<Key, Node>;
}

const node = (): Node => ({ entries: new Set(), children: new Map() });

/** What lies along a path in the trie: the entries at it and above it, and its node. */
interface Along {
  readonly above: Array<Entry>;
  readonly at: Node | undefined;
}

/**
 * A converter for one response: it keeps the response's state across its parts. Each pending
 * fragment keeps the data at its path so far and the field errors under it, which is all its
 * payload needs; the entries are found by path through a trie, so a part costs what it touches.
 */
export const createRelayConverter = (): RelayConverter => {
  const byId = new Map<string, Entry>();
  const root = node();
  /**
   * The lists the converter made, by themselves, typed as it may change them: a list it made is
   * set in place (a long stream under a pending fragment appends in constant time), and one
   * graphql made is copied first. What it gave out was serialized before the next part.
   */
  const owned = new WeakMap<List, Array<JsonValue>>();
  let started = false;

  const writableList = (list: List): Array<JsonValue> => {
    const mine = owned.get(list);
    if (mine !== undefined) {
      return mine;
    }
    const copy = [...list];
    owned.set(copy, copy);
    return copy;
  };

  /**
   * `value` with the value at `path` replaced by `change(value)`: each object on the way copied, a
   * list the converter made set in place. What the way lacks is made: an object for a name, a list
   * for an index. Undefined when the way passes through a leaf.
   */
  const updatedAt = (
    value: JsonValue | undefined,
    path: Path,
    change: (value: JsonValue | undefined) => JsonValue,
  ): JsonValue | undefined => {
    const [key, ...rest] = path;
    if (key === undefined) {
      return change(value);
    }
    if (typeof key === "number") {
      const list = value === undefined ? [] : isList(value) ? value : undefined;
      const next = list === undefined ? undefined : updatedAt(list[key], rest, change);
      if (list === undefined || next === undefined) {
        return undefined;
      }
      const writable = writableList(list);
      writable[key] = next;
      return writable;
    }
    const object = value === undefined ? {} : isObject(value) ? value : undefined;
    const next = object === undefined ? undefined : updatedAt(fieldOf(object, key), rest, change);
    return object === undefined || next === undefined ? undefined : { ...object, [key]: next };
  };

  /** The entries at `path` and above it, from the root down; and the node at `path`, if any. */
  const along = (path: Path): Along => {
    const above: Array<Entry> = [...root.entries];
    let current: Node | undefined = root;
    for (const key of path) {
      current = current.children.get(key);
      if (current === undefined) {
        break;
      }
      for (const entry of current.entries) {
        above.push(entry);
      }
    }
    return { above, at: current };
  };

  /** The entries strictly below `at`. */
  const beneath = (at: Node): Array<Entry> => {
    const found: Array<Entry> = [];
    const stack = [...at.children.values()];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      for (const entry of next.entries) {
        found.push(entry);
      }
      for (const child of next.children.values()) {
        stack.push(child);
      }
    }
    return found;
  };

  const add = (entry: Entry): void => {
    let current = root;
    for (const key of entry.path) {
      let child = current.children.get(key);
      if (child === undefined) {
        child = node();
        current.children.set(key, child);
      }
      current = child;
    }
    current.entries.add(entry);
  };

  const remove = (entry: Entry): void => {
    const way: Array<[Node, Key]> = [];
    let current: Node | undefined = root;
    for (const key of entry.path) {
      const child: Node | undefined = current.children.get(key);
      if (child === undefined) {
        return;
      }
      way.push([current, key]);
      current = child;
    }
    current.entries.delete(entry);
    // Drops the nodes left empty, from the deepest up.
    for (const [parent, key] of way.toReversed()) {
      const child = parent.children.get(key);
      if (child === undefined || child.entries.size > 0 || child.children.size > 0) {
        break;
      }
      parent.children.delete(key);
    }
  };

  /** Sets an entry's kind from the value at its path: a list is a stream's. */
  const classify = (entry: Entry, value: JsonValue | undefined): void => {
    if (entry.kind !== undefined || value === undefined) {
      return;
    }
    entry.kind = isList(value) ? "stream" : "fragment";
    if (entry.kind === "stream") {
      entry.count = isList(value) ? value.length : 0;
    }
  };

  /**
   * `value` arrived at `path`: each pending fragment at or above `path` merges it in at its place,
   * and each entry below `path` takes what lies at its own path (classified by it, when new).
   */
  const arrive = (path: Path, value: JsonValue): void => {
    const { above, at } = along(path);
    for (const entry of above) {
      const relative = path.slice(entry.path.length);
      if (relative.length === 0) {
        classify(entry, value);
      }
      if (entry.kind === "stream") {
        continue;
      }
      entry.kind = "fragment";
      entry.data = updatedAt(entry.data, relative, (old) => merged(old, value)) ?? entry.data;
    }
    for (const entry of at === undefined ? [] : beneath(at)) {
      const mine = valueAt(value, entry.path.slice(path.length));
      classify(entry, mine);
      if (entry.kind === "fragment" && mine !== undefined) {
        entry.data = merged(entry.data, mine);
      }
    }
  };

  /** How many field errors the response has given so far: each one's number. */
  let given = 0;

  /** Keeps each field error with every pending fragment at or above its path. */
  const keepErrors = (errors: ReadonlyArray<WireError>): void => {
    for (const error of errors) {
      const { path } = error;
      if (path !== undefined) {
        const kept = { order: given, error };
        given += 1;
        for (const entry of along(path).above) {
          if (entry.kind !== "stream") {
            addError(entry.errors, path.slice(entry.path.length), kept);
          }
        }
      }
    }
  };

  /** A fragment's field errors so far, in the order the response gave them. */
  const replayable = (entry: Entry): Array<WireError> =>
    keptUnder(entry.errors, []).map((kept) => kept.error);

  const entryOf = (id: JsonValue | undefined): Entry => {
    const found = typeof id === "string" ? byId.get(id) : undefined;
    if (found === undefined) {
      throw new RelayConversionError(
        `An incremental entry names an id that is not pending: ${String(id)}.`,
      );
    }
    return found;
  };

  /**
   * Adds the entries a part announces. A new one starts from what the deepest pending fragment
   * above it holds at its path (its data and field errors so far): graphql announces an entry
   * inside the work of one, or with the data it belongs to (the initial payload, a streamed item).
   */
  const announce = (pending: JsonValue | undefined): void => {
    if (pending === undefined) {
      return;
    }
    if (!isList(pending)) {
      throw new RelayConversionError("A part's pending is not a list.");
    }
    for (const announced of pending) {
      const id = memberOf(announced, "id");
      const path = memberOf(announced, "path");
      if (typeof id !== "string" || !isPath(path)) {
        throw new RelayConversionError("A pending entry has no id or no path.");
      }
      const label = memberOf(announced, "label");
      const entry: Entry = {
        path: [...path],
        label: typeof label === "string" ? label : "",
        kind: undefined,
        count: 0,
        data: undefined,
        extensions: undefined,
        errors: errorNode(),
      };
      const holder = along(entry.path).above.findLast((above) => above.kind === "fragment");
      if (holder !== undefined) {
        const mine = valueAt(holder.data, entry.path.slice(holder.path.length));
        classify(entry, mine);
        if (entry.kind === "fragment") {
          entry.data = mine;
        }
        if (entry.kind !== "stream") {
          const relative = entry.path.slice(holder.path.length);
          for (const kept of keptUnder(holder.errors, relative)) {
            addError(entry.errors, kept.error.path?.slice(entry.path.length) ?? [], kept);
          }
        }
      }
      byId.set(id, entry);
      add(entry);
    }
  };

  /** Streamed items as payloads, one per item, and the null items as failures. */
  const itemPayloads = (
    entry: Entry,
    items: List,
    errors: ReadonlyArray<WireError>,
    extensions: JsonValue | undefined,
    failures: Array<Failure>,
  ): Array<RelayPayload> => {
    entry.kind = "stream";
    const start = entry.count;
    entry.count += items.length;
    for (const [offset, item] of items.entries()) {
      arrive([...entry.path, start + offset], item);
    }
    const errorsByItem = items.map((): Array<WireError> => []);
    for (const error of errors) {
      const index = error.path === undefined ? undefined : below(error.path, entry.path)?.[0];
      const mine = typeof index === "number" ? errorsByItem[index - start] : undefined;
      if (typeof index === "number" && mine !== undefined) {
        mine.push(error);
      } else {
        errorsByItem[0]?.push(error);
      }
    }
    const payloads: Array<RelayPayload> = [];
    for (const [offset, item] of items.entries()) {
      const path = [...entry.path, start + offset];
      const mine = errorsByItem[offset] ?? [];
      if (item === null) {
        if (mine.length > 0) {
          failures.push({ label: entry.label, path, errors: mine });
        }
        continue;
      }
      payloads.push(
        payloadOf(
          item,
          mine.length === 0 ? undefined : mine.map((error) => rebased(error, path)),
          payloads.length === 0 ? extensions : undefined,
          { label: entry.label, path },
        ),
      );
    }
    return payloads;
  };

  const initial = (part: ExecutionResult): Array<RelayPayload> => {
    // The data, errors and extensions as the hooks left them; Relay reads neither `pending` nor
    // `hasNext` (the end is marked on the response's last payload).
    const data = memberOf(part, "data");
    // Each member is read once (a hook's getter may answer only once), as JSON.stringify would.
    const listed = memberOf(part, "errors");
    const errors = listed === undefined ? undefined : formattedAll(listed);
    const extensions = memberOf(part, "extensions");
    announce(memberOf(part, "pending"));
    if (data !== undefined && data !== null) {
      arrive([], data);
    }
    keepErrors(errors ?? []);
    const payload: RelayPayload = {};
    if (data !== undefined) {
      payload.data = data;
    }
    if (errors !== undefined) {
      payload.errors = errors;
    }
    if (extensions !== undefined) {
      payload.extensions = extensions;
    }
    return [payload];
  };

  const subsequent = (part: ExecutionResult): Array<RelayPayload> => {
    announce(memberOf(part, "pending"));
    const patches: Array<RelayPayload> = [];
    const failed: Array<RelayPayload> = [];
    const failures: Array<Failure> = [];
    const incremental = memberOf(part, "incremental") ?? [];
    if (!isList(incremental)) {
      throw new RelayConversionError("A part's incremental is not a list.");
    }
    for (const item of incremental) {
      const entry = entryOf(memberOf(item, "id"));
      const errors = formattedAll(memberOf(item, "errors"));
      const items = memberOf(item, "items");
      if (isList(items)) {
        for (const payload of itemPayloads(
          entry,
          items,
          errors,
          memberOf(item, "extensions"),
          failures,
        )) {
          patches.push(payload);
        }
        keepErrors(errors);
        continue;
      }
      const subPath = memberOf(item, "subPath");
      const data = memberOf(item, "data");
      // A deferred entry's extensions go on its fragment's payload, the later entries' keys
      // over the earlier ones'.
      const added = memberOf(item, "extensions");
      if (isObject(added)) {
        entry.extensions =
          entry.extensions === undefined ? added : { ...entry.extensions, ...added };
      }
      if (data !== undefined) {
        // Only a fragment's entries hold data.
        entry.kind ??= "fragment";
        arrive(isPath(subPath) ? [...entry.path, ...subPath] : entry.path, data);
      }
      keepErrors(errors);
    }
    const completed = memberOf(part, "completed") ?? [];
    if (!isList(completed)) {
      throw new RelayConversionError("A part's completed is not a list.");
    }
    for (const done of completed) {
      const id = memberOf(done, "id");
      const entry = entryOf(id);
      if (typeof id === "string") {
        byId.delete(id);
      }
      remove(entry);
      const given = memberOf(done, "errors");
      if (given !== undefined) {
        const errors = formattedAll(given);
        failures.push({ label: entry.label, path: entry.path, errors });
        // A stream's errors have no field to sit on; a fragment's are field errors.
        if (entry.kind !== "stream") {
          failed.push(
            failurePayload(entry, entry.data, errors, replayable(entry), entry.extensions),
          );
        }
      } else if (entry.kind !== "stream" && isObject(entry.data)) {
        // A fragment whose parent is null has no data.
        const replayed = replayable(entry).map((error) => rebased(error, entry.path));
        patches.push(
          payloadOf(
            entry.data,
            replayed.length === 0 ? undefined : replayed,
            entry.extensions,
            entry,
          ),
        );
      }
    }
    const payloads = [...patches, ...failed];
    const extensions = memberOf(part, "extensions");
    const ownErrors = memberOf(part, "errors");
    // The part's own extensions go on its first payload that has data (a streamed item that is
    // not an object has none: Relay streams objects).
    const index = payloads.findIndex((payload) => isObject(payload.data));
    const first = payloads[index];
    if (extensions !== undefined && first !== undefined) {
      payloads[index] = {
        ...first,
        extensions:
          isObject(first.extensions) && isObject(extensions)
            ? { ...first.extensions, ...extensions }
            : extensions,
      };
    }
    if (extensions !== undefined && first === undefined && ownErrors === undefined) {
      payloads.push({ data: null, extensions });
    }
    // Every failure, last in the part, unless the server's own errors end it.
    if (failures.length > 0) {
      payloads.push({ data: null, extensions: {}, failures });
    }
    if (ownErrors !== undefined) {
      // The server's own last payload (a failed source, an early end): it ends the operation,
      // so it comes last.
      const own: RelayPayload = { errors: formattedAll(ownErrors) };
      if (extensions !== undefined && first === undefined) {
        own.extensions = extensions;
      }
      payloads.push(own);
    }
    return payloads;
  };

  return {
    convert: (part, hasNext) => {
      let payloads: Array<RelayPayload>;
      if (started) {
        payloads = subsequent(part);
      } else {
        started = true;
        payloads = initial(part);
      }
      if (!hasNext) {
        const last = payloads.at(-1);
        if (last === undefined) {
          payloads.push({ data: null, extensions: {}, hasNext: false });
        } else {
          last.hasNext = false;
        }
      }
      return payloads;
    },
    retained: () => {
      let total = 0;
      for (const entry of byId.values()) {
        total += sizeOf(entry.data) + countOf(entry.errors);
      }
      return total;
    },
  };
};
