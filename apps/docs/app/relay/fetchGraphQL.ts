// The app's fetch function: POSTs an operation to /graphql, accepting gratos-server's incremental
// format, and hands Relay each part converted (app/relay/convert.ts). The response cache answers
// first: in the browser it holds the payloads the server loader sent for hydration
// (app/relay/environment.ts), so hydration fetches nothing.
import { Observable } from "relay-runtime";
import type {
  GraphQLResponse,
  GraphQLSingularResponse,
  QueryResponseCache,
  RequestParameters,
  Variables,
} from "relay-runtime";

import { parseJson, toRelayPayloads } from "./convert.ts";
import { readParts } from "./multipart.ts";

/** What a GraphQL request to gratos-server accepts: incremental delivery, then JSON. */
export const ACCEPT =
  "multipart/mixed; deferSpec=20220824, application/graphql-response+json, application/json";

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
 * Reads `response` to its end, converting each part; `next` gets every Relay payload. A body
 * that ends before a part says the response is done (hasNext: false, or a single result) was
 * cut short: that rejects.
 */
export const readResponse = async (
  response: Response,
  next: (payload: GraphQLSingularResponse) => void,
): Promise<void> => {
  for await (const text of readParts(response)) {
    const { payloads, done } = toRelayPayloads(parseJson(text));
    for (const payload of payloads) {
      next(payload);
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
  readonly fetch?: typeof fetch;
}

/** A Relay fetch function over gratos-server. */
export const createFetch =
  (options: FetchOptions) =>
  (params: RequestParameters, variables: Variables): Observable<GraphQLResponse> => {
    const cached = options.cache?.get(cacheKeyOf(params), variables);
    if (cached !== null && cached !== undefined) {
      return Observable.from(cached);
    }
    return Observable.create<GraphQLResponse>((sink) => {
      const doFetch = options.fetch ?? globalThis.fetch;
      const controller = new AbortController();
      doFetch(options.url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: ACCEPT },
        body: requestBody(params, variables),
        signal: controller.signal,
      })
        .then((response) => readResponse(response, (payload) => sink.next(payload)))
        .then(
          () => {
            sink.complete();
          },
          (error: unknown) => {
            if (!controller.signal.aborted) {
              sink.error(error instanceof Error ? error : new Error(String(error)));
            }
          },
        );
      return () => {
        controller.abort();
      };
    });
  };
