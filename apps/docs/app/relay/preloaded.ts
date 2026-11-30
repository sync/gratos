// The SSR contract (docs/plan.html, "The SSR contract"). A route's server loader runs its query
// in process (preload), waits for every payload, @defer and @stream included, and returns them
// converted, as one array. The route component puts them into its environment's response cache
// and loads the query from there (usePreloaded), so the server render and the hydration read the
// same payloads and the browser fetches nothing; once hydrated, the entry is removed. On client
// navigation, the route's clientLoader calls loadQuery over /graphql instead, and waits for the
// initial payload (loadInitial): the current page stays on screen until the next one can render,
// and the deferred and streamed parts arrive after it. A page whose last load completed cleanly
// (every payload arrived, none with errors, and no deferred fragment or stream failed), hydrated
// or not, is served from the store (store-or-network) and renders at once, with no request; any
// other is fetched again (network-only).
import { useEffect, useMemo } from "react";
import { loadQuery, useRelayEnvironment } from "react-relay";
import type { GraphQLTaggedNode, PreloadedQuery } from "react-relay";
import type { RouterContextProvider } from "react-router";
import { createOperationDescriptor, getRequest } from "relay-runtime";
import type {
  Environment,
  GraphQLResponse,
  GraphQLSingularResponse,
  OperationType,
  PayloadError,
  SelectorData,
  Subscription,
  Variables,
  VariablesOf,
} from "relay-runtime";

import { graphqlContext } from "../context.ts";
import { cacheOf } from "./environment.ts";
import { ACCEPT, cacheKeyOf, failureMetadata, readResponse, requestBody } from "./fetchGraphQL.ts";

/**
 * What a server loader returns: every payload of its query, converted for Relay, and whether a
 * deferred fragment or a stream of the response failed (a failed stream is in no payload).
 */
export interface Preloaded<T extends OperationType> {
  readonly preloaded: {
    readonly key: string;
    readonly variables: VariablesOf<T>;
    readonly payloads: ReadonlyArray<GraphQLSingularResponse>;
    readonly hadFailures: boolean;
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
  /**
   * The route takes the query (usePreloaded, once it is on screen): from then on, only disposing
   * `ref` releases it, not an abort of the navigation's signal.
   */
  readonly claim: () => void;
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
 * The operations whose last load completed cleanly: every payload arrived, none carried errors,
 * and no deferred fragment or stream failed. Only these are served from the store: a load left
 * mid-stream leaves partial data that Relay calls available, and so does a stream that failed (it
 * ends the response like any other, its list holding the items before the failure, and only the
 * fetch function's onFailure says so); a response with errors is not one to serve again. The
 * key is Relay's request identifier: the query and its variables.
 */
const completeIn = perEnvironment(() => new Set<string>());

/** The operation's key in completeIn. */
const identifierOf = (query: GraphQLTaggedNode, variables: Variables): string =>
  createOperationDescriptor(getRequest(query), variables).request.identifier;

/** Whether a payload carries errors. */
const hasErrors = (payload: GraphQLResponse): boolean =>
  "errors" in payload && (payload.errors?.length ?? 0) > 0;

/**
 * Runs `query` in process for the document `request`, and returns every payload, converted, and
 * whether a deferred fragment or a stream failed.
 */
export const preload = async <T extends OperationType>(
  context: Readonly<RouterContextProvider>,
  request: Request,
  query: GraphQLTaggedNode,
  variables: VariablesOf<T>,
): Promise<Preloaded<T>> => {
  const { params } = getRequest(query);
  const graphql = context.get(graphqlContext);
  const { payloads, hadFailures } = await graphql.execute(
    new Request(new URL("/graphql", request.url), {
      method: "POST",
      headers: { "content-type": "application/json", accept: ACCEPT },
      body: requestBody(params, variables),
      // Aborted with the document request: the query is cancelled with the page.
      signal: request.signal,
    }),
    async (response) => {
      const all: Array<GraphQLSingularResponse> = [];
      let failed = false;
      await readResponse(
        response,
        (payload) => {
          all.push(payload);
        },
        () => {
          failed = true;
        },
      );
      return { payloads: all, hadFailures: failed };
    },
  );
  return { preloaded: { key: cacheKeyOf(params), variables, payloads, hadFailures } };
};

/** The data and errors of a query's first payload (the app's network never sends a batch). */
const initialOf = (payload: GraphQLResponse | undefined): Initial =>
  payload === undefined
    ? {}
    : {
        data: "data" in payload ? payload.data : undefined,
        errors: "errors" in payload ? payload.errors : undefined,
      };

/** How long a clientLoader waits for its query's initial payload: then it rejects. */
export const FIRST_PAYLOAD_TIMEOUT_MS = 30_000;

/**
 * How long a loaded query waits for its route to take it (`claim`): then it is released. React
 * Router may replace a loader's result before its route commits, and then never aborts its signal.
 */
export const UNCLAIMED_RELEASE_MS = 10_000;

/**
 * A load of one operation, shared by every clientLoader that asks for the operation while it is
 * in flight, each an owner: react-relay 21's loadQuery dedupes a second load of an operation in
 * flight, and disposing that second ref leaves the request running, so no second one is made.
 * The load is disposed when its last owner leaves.
 */
interface Shared {
  readonly ref: PreloadedQuery<OperationType>;
  owners: number;
  readonly leave: () => void;
}

/** The network loads in flight, by operation. */
const inFlightIn = perEnvironment(() => new Map<string, Shared>());

/**
 * Starts a load of the operation `id`: from the store when its last load completed cleanly, else
 * from the network. A network load is shared while it is in flight, and the operation is complete
 * again only once the load completes with no payload carrying errors and no failure of its
 * response (failureMetadata): one that errors, fails, or is cancelled, leaves it out.
 */
const start = <T extends OperationType>(
  environment: Environment,
  id: string,
  query: GraphQLTaggedNode,
  variables: VariablesOf<T>,
): Shared => {
  const complete = completeIn(environment);
  const inFlight = inFlightIn(environment);
  let clean = true;
  const fetchPolicy = complete.has(id) ? "store-or-network" : "network-only";
  const ref = loadQuery<T>(environment, query, variables, {
    fetchPolicy,
    // The fetch function reports a failed deferred fragment or stream of this load's response here.
    networkCacheConfig: {
      metadata: failureMetadata(() => {
        clean = false;
      }),
    },
  });
  const landed = () => {
    if (inFlight.get(id) === shared) {
      inFlight.delete(id);
    }
  };
  const shared: Shared = {
    ref,
    owners: 0,
    leave: () => {
      shared.owners -= 1;
      if (shared.owners === 0) {
        landed();
        ref.dispose();
      }
    },
  };
  const { source } = ref;
  if (source !== null && source !== undefined) {
    complete.delete(id);
    inFlight.set(id, shared);
    source.subscribe({
      next: (payload) => {
        clean &&= !hasErrors(payload);
      },
      error: landed,
      complete: () => {
        landed();
        if (clean) {
          complete.add(id);
        }
      },
    });
  }
  return shared;
};

/**
 * Loads `query` over the environment's network (/graphql in the browser), and resolves once its
 * initial payload is in the store; its deferred and streamed parts keep arriving. When its last
 * load completed cleanly (completeIn), the store serves it (store-or-network): it resolves at once
 * and nothing is fetched. A load of the query already in flight is shared (Shared). A request that
 * fails before its initial payload, or sends none within FIRST_PAYLOAD_TIMEOUT_MS, rejects and
 * releases the query; so does an abort of `signal`, until the route takes the query (`claim`). A
 * query the route has not taken within UNCLAIMED_RELEASE_MS of loading is released too.
 *
 * It waits on `ref.source`, which replays loadQuery's one request (react-relay 21's loadQuery
 * subscribes to the network itself, and `source` reads its ReplaySubject): subscribing starts no
 * second request, and neither does usePreloadedQuery, which reads the same `source`.
 */
export const loadInitial = <T extends OperationType>(
  environment: Environment,
  query: GraphQLTaggedNode,
  variables: VariablesOf<T>,
  signal: AbortSignal,
): Promise<Loaded<T>> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const id = identifierOf(query, variables);
    const shared = inFlightIn(environment).get(id) ?? start<T>(environment, id, query, variables);
    shared.owners += 1;
    let released = false;
    let subscription: Subscription | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let unclaimed: ReturnType<typeof setTimeout> | undefined;
    const stopWaiting = () => {
      clearTimeout(timeout);
      subscription?.unsubscribe();
    };
    const release = () => {
      if (!released) {
        released = true;
        stopWaiting();
        clearTimeout(unclaimed);
        signal.removeEventListener("abort", onAbort);
        shared.leave();
      }
    };
    const fail = (error: unknown) => {
      release();
      reject(error);
    };
    // Until the route takes the query, an aborted navigation releases it, even once it resolved:
    // React Router discards that result.
    const onAbort = () => {
      fail(signal.reason);
    };
    signal.addEventListener("abort", onAbort);
    const claim = () => {
      clearTimeout(unclaimed);
      signal.removeEventListener("abort", onAbort);
    };
    // This owner's reference: disposing it releases this owner only.
    const ref: PreloadedQuery<T> = {
      ...shared.ref,
      variables,
      dispose: release,
      get isDisposed() {
        return released;
      },
    };
    const loaded = (initial: Initial) => {
      // A result React Router replaces before its route commits is never taken, and its signal
      // never aborted: release it once it has waited long enough.
      unclaimed = setTimeout(release, UNCLAIMED_RELEASE_MS);
      resolve({ ref, initial, claim });
    };
    const { source } = shared.ref;
    if (source === null || source === undefined) {
      // Served by the store: read the query's data from it.
      const { fragment } = createOperationDescriptor(getRequest(query), variables);
      loaded({ data: environment.lookup(fragment).data });
      return;
    }
    source.subscribe({
      start: (started) => {
        subscription = started;
        timeout = setTimeout(() => {
          fail(new Error(`${ref.name} sent no payload in ${FIRST_PAYLOAD_TIMEOUT_MS / 1000} s.`));
        }, FIRST_PAYLOAD_TIMEOUT_MS);
      },
      next: (response) => {
        stopWaiting();
        loaded(initialOf(response));
      },
      error: fail,
      complete: () => {
        fail(new Error(`${ref.name} completed without a payload.`));
      },
    });
  });

/**
 * Loads `query` from its server loader's payloads, through the response cache: the hydration. The
 * server loader read every payload (readResponse rejects a response cut short), so the query is
 * complete when none of them carries errors and nothing of the response failed.
 */
export const hydrate = <T extends OperationType>(
  environment: Environment,
  query: GraphQLTaggedNode,
  { key, variables, payloads, hadFailures }: Preloaded<T>["preloaded"],
): PreloadedQuery<T> => {
  const complete = completeIn(environment);
  const id = identifierOf(query, variables);
  if (hadFailures || payloads.some(hasErrors)) {
    complete.delete(id);
  } else {
    complete.add(id);
  }
  cacheOf(environment).set(key, variables, [...payloads]);
  return loadQuery<T>(environment, query, variables, { fetchPolicy: "network-only" });
};

/**
 * The query a route renders: hydrated from its server loader's payloads, or the clientLoader's.
 * A clientLoader's query released before its route rendered (it waited past UNCLAIMED_RELEASE_MS,
 * say behind a slow route chunk) is loaded again, from the network, rather than read disposed.
 */
export const queryFor = <T extends OperationType>(
  environment: Environment,
  query: GraphQLTaggedNode,
  data: QueryData<T>,
): PreloadedQuery<T> => {
  if ("preloaded" in data) {
    return hydrate<T>(environment, query, data.preloaded);
  }
  if (!data.ref.isDisposed) {
    return data.ref;
  }
  // The same tracked load a clientLoader makes (start), so the reload counts toward the operation's
  // clean completion like any other.
  const { variables } = data.ref;
  const id = identifierOf(query, variables);
  const shared = inFlightIn(environment).get(id) ?? start<T>(environment, id, query, variables);
  shared.owners += 1;
  let released = false;
  return {
    ...shared.ref,
    variables,
    dispose: () => {
      if (!released) {
        released = true;
        shared.leave();
      }
    },
    get isDisposed() {
      return released;
    },
  };
};

/** The route's query: loaded from its server loader's payloads, or the clientLoader's. */
export const usePreloaded = <T extends OperationType>(
  query: GraphQLTaggedNode,
  data: QueryData<T>,
): PreloadedQuery<T> => {
  const environment = useRelayEnvironment();
  const ref = useMemo(() => queryFor(environment, query, data), [environment, query, data]);
  useEffect(() => {
    if ("preloaded" in data) {
      // Hydrated: a later navigation back to this page never reads these payloads again.
      cacheOf(environment).clear();
    } else if (ref === data.ref) {
      data.claim();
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
