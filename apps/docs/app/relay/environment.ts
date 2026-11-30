// The Relay environments: one per document request on the server (entry.server.tsx), one in the
// browser (entry.client.tsx and the clientLoaders). Each has a response cache, which the route
// fills with the payloads its server loader sent (app/relay/preloaded.ts): its fetch function
// answers from the cache first. On the server nothing else is fetched (a query the loader did
// not preload is an error); in the browser a miss goes to /graphql.
import {
  Environment,
  Network,
  Observable,
  QueryResponseCache,
  RecordSource,
  Store,
} from "relay-runtime";
import type { FetchFunction, INetwork } from "relay-runtime";

import { createSubscribe } from "./eventStream.ts";
import { cacheKeyOf, createFetch } from "./fetchGraphQL.ts";

const caches = new WeakMap<Environment, QueryResponseCache>();

/** The response cache of `environment`. */
export const cacheOf = (environment: Environment): QueryResponseCache => {
  const cache = caches.get(environment);
  if (cache === undefined) {
    throw new Error("This Relay environment was not made by app/relay/environment.ts.");
  }
  return cache;
};

const make = (isServer: boolean, network: (cache: QueryResponseCache) => INetwork): Environment => {
  // Ten minutes: an entry is removed once the page has hydrated, long before that.
  const cache = new QueryResponseCache({ size: 10, ttl: 10 * 60_000 });
  const environment = new Environment({
    isServer,
    network: network(cache),
    store: new Store(new RecordSource()),
  });
  caches.set(environment, cache);
  return environment;
};

/** A new environment for one document request: it answers only from its response cache. */
export const createServerEnvironment = (): Environment =>
  make(true, (cache) => {
    const fetchFn: FetchFunction = (params, variables) => {
      const cached = cache.get(cacheKeyOf(params), variables);
      return cached === null
        ? Observable.create((sink) => {
            sink.error(new Error(`${params.name} was not preloaded by its route's loader.`));
          })
        : Observable.from(cached);
    };
    return Network.create(fetchFn);
  });

let browser: Environment | undefined;

/** The browser's one environment, over /graphql. */
export const clientEnvironment = (): Environment =>
  (browser ??= make(false, (cache) =>
    Network.create(createFetch({ url: "/graphql", cache }), createSubscribe({ url: "/graphql" })),
  ));
