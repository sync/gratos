// The app's fetch function: POSTs an operation to /graphql, accepting Relay's own payloads
// (incrementalSpec=relay, docs/plan.html R1), which gratos-server converts for Relay itself, and
// hands Relay each payload as it is. From a server that sends graphql 17's incremental format or
// the 2022 one instead (the Content-Type says which), it converts each part: by
// app/relay/convertV02.ts or app/relay/convert.ts. The response cache answers first: in the
// browser it holds the payloads the server loader sent for hydration (app/relay/environment.ts),
// so hydration fetches nothing.
import { Observable } from "relay-runtime";
import type {
  CacheConfig,
  GraphQLResponse,
  GraphQLSingularResponse,
  QueryResponseCache,
  RequestParameters,
  Variables,
} from "relay-runtime";

import {
  errorsOf,
  isJsonList,
  isJsonObject,
  isPath,
  objectOf,
  parseJson,
  payloadOf,
  toRelayPayloads,
} from "./convert.ts";
import type { Converter, Failure, JsonObject } from "./convert.ts";
import { createConverter } from "./convertV02.ts";
import { isStaleDocument } from "../reload.ts";
import { readParts } from "./multipart.ts";

/**
 * What a GraphQL request to gratos-server accepts: incremental delivery as Relay's own payloads
 * (gratos-server's `incrementalSpec=relay`), else, at lower qualities, for a server that does not
 * send them, graphql 17's format (`incrementalSpec=v0.2`, which runs a field selected both
 * deferred and not once) and the 2022 one, which the converters read, then JSON. The fetch
 * function and the server loader's in-process request (app/relay/preloaded.ts) both send it.
 */
export const ACCEPT =
  "multipart/mixed; incrementalSpec=relay, multipart/mixed; incrementalSpec=v0.2; q=0.9, multipart/mixed; deferSpec=20220824; q=0.8, application/graphql-response+json, application/json";

/**
 * The same, asking for graphql 17's format first (the 2022 one at a lower quality), which the
 * converters read: what the playground sends, since it shows what the server sent, and runs
 * queries whose @defer has no label, which Relay's payloads refuse.
 */
export const ACCEPT_V02 =
  "multipart/mixed; incrementalSpec=v0.2, multipart/mixed; deferSpec=20220824; q=0.9, application/graphql-response+json, application/json";

/** The same, asking for the 2022 format (`deferSpec=20220824`), which the fallback converter reads. */
export const ACCEPT_2022 =
  "multipart/mixed; deferSpec=20220824, application/graphql-response+json, application/json";

/**
 * One part of Relay's own payloads (incrementalSpec=relay), passed through: the part is an array
 * of payloads Relay reads as they are. A payload's `failures` member (on a payload Relay skips)
 * lists what failed in the part, and `hasNext: false` marks the response's last payload.
 */
export const fromRelayPayloads: Converter = (part) => {
  if (!isJsonList(part)) {
    throw new TypeError("A part of Relay's payloads is not a list.");
  }
  const payloads: Array<GraphQLSingularResponse> = [];
  const failures: Array<Failure> = [];
  let done = false;
  for (const payload of part) {
    if (!isJsonObject(payload)) {
      throw new TypeError("A Relay payload is not an object.");
    }
    const listed = payload["failures"];
    if (isJsonList(listed)) {
      for (const failure of listed) {
        if (isJsonObject(failure) && isPath(failure["path"])) {
          const label = failure["label"];
          failures.push({
            label: typeof label === "string" ? label : "",
            path: [...failure["path"]],
            errors: errorsOf(failure["errors"]) ?? [],
          });
        }
      }
    }
    done ||= payload["hasNext"] === false;
    payloads.push(relayPayloadOf(payload));
  }
  return { payloads, failures, done };
};

/**
 * A payload of Relay's own, typed as Relay reads it, its members checked as the converters check
 * theirs: a payload Relay skips (`data: null`, extensions, no errors) stays one.
 */
const relayPayloadOf = (payload: JsonObject): GraphQLSingularResponse => {
  const errors = errorsOf(payload["errors"]);
  const extensions = objectOf(payload["extensions"], "extensions");
  if (payload["data"] === null && errors === undefined && extensions !== undefined) {
    return { data: null, extensions: { ...extensions } };
  }
  const label = payload["label"];
  const path = payload["path"];
  return payloadOf(
    payload["data"],
    errors,
    extensions,
    typeof label === "string" && isPath(path) ? { label, path: [...path] } : undefined,
  );
};

/**
 * The converter for a response, by its Content-Type: none for Relay's own payloads
 * (`incrementalSpec=relay`), graphql 17's format's when it names `incrementalSpec=v0.2`, else the
 * 2022 one's (which also reads a single JSON result).
 */
export const converterFor = (contentType: string | null): Converter => {
  if (contentType !== null && /;\s*incrementalspec="?relay"?\s*(;|$)/i.test(contentType)) {
    return fromRelayPayloads;
  }
  return contentType !== null && /;\s*incrementalspec="?v0\.2"?\s*(;|$)/i.test(contentType)
    ? createConverter()
    : toRelayPayloads;
};

/**
 * The JSON body of a request for `params` with `variables`: the operation's persisted id as
 * `documentId`, never its text. relay-compiler persists every operation (persistConfig), so its
 * artifact has an id and no text, and the server runs only the documents of that map
 * (trustedDocuments()). An operation without an id was not persisted: that throws.
 */
export const requestBody = (params: RequestParameters, variables: Variables): string => {
  if (params.id === null) {
    throw new Error(
      `${params.name} has no persisted id: run \`pnpm codegen\` at the repo root, or \`pnpm relay\` in apps/docs.`,
    );
  }
  return JSON.stringify({ documentId: params.id, operationName: params.name, variables });
};

/** The key of an operation in a response cache. */
export const cacheKeyOf = (params: RequestParameters): string => params.id ?? params.cacheID;

/**
 * Reads `response` to its end, converting each part; `next` gets every Relay payload, and
 * `onFailure` each deferred fragment or stream that failed (Converted.failures). A body that ends
 * before a part says the response is done (hasNext: false, or a single result) was cut short:
 * that rejects.
 */
export const readResponse = async (
  response: Response,
  next: (payload: GraphQLSingularResponse) => void,
  onFailure: (failure: Failure) => void = () => {},
): Promise<void> => {
  const convert = converterFor(response.headers.get("content-type"));
  for await (const text of readParts(response)) {
    const { payloads, failures, done } = convert(parseJson(text));
    for (const payload of payloads) {
      next(payload);
    }
    for (const failure of failures) {
      onFailure(failure);
    }
    if (done) {
      return;
    }
  }
  throw new Error("The response ended before its last part (hasNext: false).");
};

export interface FetchOptions {
  readonly url: string;
  readonly cache?: QueryResponseCache | undefined;
  readonly fetch?: typeof fetch | undefined;
  /** The Accept header. Default: ACCEPT (Relay's own payloads, then the other two formats). */
  readonly accept?: string | undefined;
  /**
   * Each deferred fragment or stream that failed. A failed fragment's errors are field errors in
   * Relay's store too (read them with @catch); a failed stream's are only here. Default: none.
   */
  readonly onFailure?: ((failure: Failure) => void) | undefined;
  /**
   * Called when the server no longer trusts the operation's documentId (a page from before a
   * deploy): true when it reloads the page (app/reload.ts), and the request then never settles.
   * Default: none, the payload reaches Relay as any other.
   */
  readonly onStaleDocument?: (() => boolean) | undefined;
}

/** Each load's own failure listener, by its networkCacheConfig's metadata (failureMetadata). */
const listeners = new WeakMap<object, (failure: Failure) => void>();

/**
 * The networkCacheConfig metadata that ties `listener` to one load's response: given as
 * loadQuery's `networkCacheConfig.metadata`, the fetch function hands `listener` each failure of
 * the response it fetches for that load, as it hands them to `onFailure`.
 */
export const failureMetadata = (listener: (failure: Failure) => void) => {
  const metadata = {};
  listeners.set(metadata, listener);
  return metadata;
};

/** A Relay fetch function over gratos-server. */
export const createFetch =
  (options: FetchOptions) =>
  (
    params: RequestParameters,
    variables: Variables,
    cacheConfig?: CacheConfig,
  ): Observable<GraphQLResponse> => {
    const metadata = cacheConfig?.metadata;
    const listener = metadata === undefined ? undefined : listeners.get(metadata);
    const onFailure = (failure: Failure) => {
      options.onFailure?.(failure);
      listener?.(failure);
    };
    const cached = options.cache?.get(cacheKeyOf(params), variables);
    if (cached !== null && cached !== undefined) {
      return Observable.from(cached);
    }
    return Observable.create<GraphQLResponse>((sink) => {
      const doFetch = options.fetch ?? globalThis.fetch;
      const controller = new AbortController();
      /** Set once a retired documentId reloads the page: nothing more reaches Relay. */
      let reloading = false;
      doFetch(options.url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: options.accept ?? ACCEPT },
        body: requestBody(params, variables),
        signal: controller.signal,
      })
        .then((response) =>
          readResponse(
            response,
            (payload) => {
              if (reloading) {
                return;
              }
              if (isStaleDocument(payload) && options.onStaleDocument?.() === true) {
                reloading = true;
                return;
              }
              sink.next(payload);
            },
            onFailure,
          ),
        )
        .then(
          () => {
            if (!reloading) {
              sink.complete();
            }
          },
          (error: unknown) => {
            if (!controller.signal.aborted && !reloading) {
              sink.error(error instanceof Error ? error : new Error(String(error)));
            }
          },
        );
      return () => {
        controller.abort();
      };
    });
  };
