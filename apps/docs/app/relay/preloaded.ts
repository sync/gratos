// The SSR contract (docs/plan.html, "The SSR contract"). A route's server loader runs its query
// in process (preload), waits for every payload, @defer and @stream included, and returns them
// converted, as one array. The route component puts them into its environment's response cache
// and loads the query from there (usePreloaded), so the server render and the hydration read the
// same payloads and the browser fetches nothing; once hydrated, the entry is removed. On client
// navigation, the route's clientLoader calls loadQuery over /graphql instead, and waits for the
// initial payload (loadInitial): the current page stays on screen until the next one can render,
// and the deferred and streamed parts arrive after it. A page whose last load completed cleanly
// (every payload arrived, none with errors), hydrated or not, is served from the store
// (store-or-network) and renders at once, with no request; any other is fetched again
// (network-only).
import { useEffect, useMemo } from "react";
import { loadQuery, useRelayEnvironment } from "react-relay";
import type { GraphQLTaggedNode, PreloadedQuery } from "react-relay";
import type { RouterContextProvider } from "react-router";
import { createOperationDescriptor, getRequest } from "relay-runtime";
import type {
  Environment,
  GraphQLResponse,
  GraphQLSingularResponse,
  Observable,
  OperationType,
  PayloadError,
  SelectorData,
  Subscription,
  Variables,
  VariablesOf,
} from "relay-runtime";

import { graphqlContext } from "../context.ts";
import { cacheOf } from "./environment.ts";
import { ACCEPT, cacheKeyOf, readResponse, requestBody } from "./fetchGraphQL.ts";

/** What a server loader returns: every payload of its query, converted for Relay. */
export interface Preloaded<T extends OperationType> {
  readonly preloaded: {
    readonly key: string;
    readonly variables: VariablesOf<T>;
    readonly payloads: ReadonlyArray<GraphQLSingularResponse>;
  };
}

/** What the loaders check of a query's initial payload: its data, and its errors. */
export interface Initial {
  readonly data?: SelectorData | null | undefined;
  readonly errors?: ReadonlyArray<PayloadError> | undefined;
}

/**
 * What a clientLoader returns: the query, whose initial payload is in the store, still loading its
 * deferred and streamed parts; and that initial payload, or the store's data when the store
 * served the query.
 */
export interface Loaded<T extends OperationType> {
  readonly ref: PreloadedQuery<T>;
  readonly initial: Initial;
}

export type QueryData<T extends OperationType> = Preloaded<T> | Loaded<T>;

/** A value per environment, made on first use. */
const perEnvironment = <V>(make: () => V): ((environment: Environment) => V) => {
  const values = new WeakMap<Environment, V>();
  return (environment) => {
    let value = values.get(environment);
    if (value === undefined) {
      value = make();
      values.set(environment, value);
    }
    return value;
  };
};

/**
 * The operations whose last load completed cleanly: every payload arrived, and none carried
 * errors. Only these are served from the store: a load left mid-stream leaves partial data that
 * Relay calls available, and a response with errors is not one to serve again. The key is Relay's
 * request identifier: the query and its variables.
 */
const completeIn = perEnvironment(() => new Set<string>());

/** The operation's key in completeIn. */
const identifierOf = (query: GraphQLTaggedNode, variables: Variables): string =>
  createOperationDescriptor(getRequest(query), variables).request.identifier;

/** Whether a payload carries errors. */
const hasErrors = (payload: GraphQLResponse): boolean =>
  "errors" in payload && (payload.errors?.length ?? 0) > 0;

/** Runs `query` in process for the document `request`, and returns every payload, converted. */
export const preload = async <T extends OperationType>(
  context: Readonly<RouterContextProvider>,
  request: Request,
  query: GraphQLTaggedNode,
  variables: VariablesOf<T>,
): Promise<Preloaded<T>> => {
  const { params } = getRequest(query);
  const graphql = context.get(graphqlContext);
  const payloads = await graphql.execute(
    new Request(new URL("/graphql", request.url), {
      method: "POST",
      headers: { "content-type": "application/json", accept: ACCEPT },
      body: requestBody(params, variables),
      // Aborted with the document request: the query is cancelled with the page.
      signal: request.signal,
    }),
    async (response) => {
      const all: Array<GraphQLSingularResponse> = [];
      await readResponse(response, (payload) => {
        all.push(payload);
      });
      return all;
    },
  );
  return { preloaded: { key: cacheKeyOf(params), variables, payloads } };
};

const isSingular = (response: GraphQLResponse): response is GraphQLSingularResponse =>
  !Array.isArray(response);

/** The data and errors of a response's first payload: Relay's network may hand it a batch. */
const initialOf = (response: GraphQLResponse | undefined): Initial => {
  const first = response === undefined || isSingular(response) ? response : response[0];
  return first === undefined
    ? {}
    : {
        data: "data" in first ? first.data : undefined,
        errors: "errors" in first ? first.errors : undefined,
      };
};

/**
 * Records a network load of the operation `id`: the operation is complete again only once this
 * load completes, with no payload carrying errors. One that errors or is cancelled leaves it out.
 */
const track = (environment: Environment, id: string, source: Observable<GraphQLResponse>) => {
  const complete = completeIn(environment);
  complete.delete(id);
  let clean = true;
  source.subscribe({
    next: (payload) => {
      clean &&= !hasErrors(payload);
    },
    complete: () => {
      if (clean) {
        complete.add(id);
      }
    },
  });
};

/**
 * Loads `query` over the environment's network (/graphql in the browser), and resolves once its
 * initial payload is in the store; its deferred and streamed parts keep arriving. When its last
 * load completed cleanly (completeIn), the store serves it (store-or-network): it resolves at once
 * and nothing is fetched. A request that fails before its initial payload, or that `signal`
 * aborts, rejects, and releases the query.
 *
 * It waits on `ref.source`, which replays loadQuery's one request (react-relay 21's loadQuery
 * subscribes to the network itself, and `source` reads its ReplaySubject): subscribing starts no
 * second request, and neither does usePreloadedQuery, which reads the same `source`.
 */
export const loadInitial = async <T extends OperationType>(
  environment: Environment,
  query: GraphQLTaggedNode,
  variables: VariablesOf<T>,
  signal: AbortSignal,
): Promise<Loaded<T>> => {
  const id = identifierOf(query, variables);
  const fetchPolicy = completeIn(environment).has(id) ? "store-or-network" : "network-only";
  const ref = loadQuery<T>(environment, query, variables, { fetchPolicy });
  const { source } = ref;
  if (source === null || source === undefined) {
    // Served by the store: read the query's data from it.
    const { fragment } = createOperationDescriptor(getRequest(query), variables);
    return { ref, initial: { data: environment.lookup(fragment).data } };
  }
  track(environment, id, source);
  try {
    const initial = await new Promise<Initial>((resolve, reject) => {
      let subscription: Subscription | undefined;
      const settle = () => {
        subscription?.unsubscribe();
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        settle();
        reject(signal.reason);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort);
      source.subscribe({
        start: (started) => {
          subscription = started;
        },
        next: (response) => {
          settle();
          resolve(initialOf(response));
        },
        error: (error: Error) => {
          settle();
          reject(error);
        },
        complete: () => {
          settle();
          reject(new Error(`${ref.name} completed without a payload.`));
        },
      });
    });
    return { ref, initial };
  } catch (error) {
    ref.dispose();
    throw error;
  }
};

/**
 * Loads `query` from its server loader's payloads, through the response cache: the hydration. The
 * server loader read every payload (readResponse rejects a response cut short), so the query is
 * complete when none of them carries errors.
 */
export const hydrate = <T extends OperationType>(
  environment: Environment,
  query: GraphQLTaggedNode,
  { key, variables, payloads }: Preloaded<T>["preloaded"],
): PreloadedQuery<T> => {
  const complete = completeIn(environment);
  const id = identifierOf(query, variables);
  if (payloads.some(hasErrors)) {
    complete.delete(id);
  } else {
    complete.add(id);
  }
  cacheOf(environment).set(key, variables, [...payloads]);
  return loadQuery<T>(environment, query, variables, { fetchPolicy: "network-only" });
};

/** The route's query: loaded from its server loader's payloads, or the clientLoader's. */
export const usePreloaded = <T extends OperationType>(
  query: GraphQLTaggedNode,
  data: QueryData<T>,
): PreloadedQuery<T> => {
  const environment = useRelayEnvironment();
  const ref = useMemo(
    () => ("ref" in data ? data.ref : hydrate<T>(environment, query, data.preloaded)),
    [environment, query, data],
  );
  useEffect(() => {
    if ("preloaded" in data) {
      // Hydrated: a later navigation back to this page never reads these payloads again.
      cacheOf(environment).clear();
    }
    return () => {
      ref.dispose();
    };
  }, [environment, data, ref]);
  return ref;
};

/** The query's initial payload, from either loader. */
const initialFrom = <T extends OperationType>(loaded: QueryData<T>): Initial =>
  "ref" in loaded ? loaded.initial : initialOf(loaded.preloaded.payloads[0]);

/**
 * Whether the query found its root `field`: false when the initial payload's data holds null
 * there (a page with no such slug), so the loader can answer a 404.
 */
export const found = <T extends OperationType>(loaded: QueryData<T>, field: string): boolean => {
  const { data } = initialFrom(loaded);
  return data !== null && data !== undefined && field in data && data[field] !== null;
};

/** Whether the query's first payload carries errors: a failed lookup, not an absent record. */
export const failed = <T extends OperationType>(loaded: QueryData<T>): boolean => {
  return (initialFrom(loaded).errors?.length ?? 0) > 0;
};
