// The Relay environments: one per document request on the server (entry.server.tsx), one in the
// browser (entry.client.tsx and the clientLoaders). Each has a response cache, which the route
// fills with the payloads its server loader sent (app/relay/preloaded.ts): its fetch function
// answers from the cache first. On the server nothing else is fetched (a query the loader did
// not preload is an error); in the browser a miss goes to /graphql.
//
// Both set `deferDeduplicatedFields: true` for the fallback converter of graphql 17's
// incremental format: there a field selected both deferred and not is sent once, in the initial
// payload, so a deferred payload lacks it, and Relay reads such a payload without a missing-field
// warning only with this option (relay#5083). Relay's own payloads, which gratos-server sends the
// app (docs/plan.html R1), hold each fragment's whole selection and need it not. Relay's
// TypeScript declarations do not have it yet, hence RelayConfig.
import {
  Environment,
  Network,
  Observable,
  QueryResponseCache,
  RecordSource,
  Store,
} from "relay-runtime";
import type { EnvironmentConfig, FetchFunction, INetwork } from "relay-runtime";

import { reloadForStaleBuild } from "../reload.ts";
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

/** Relay's environment config, with the option its declarations lack (relay-runtime 21.0.1). */
export interface RelayConfig extends EnvironmentConfig {
  readonly deferDeduplicatedFields: boolean;
}

const make = (isServer: boolean, network: (cache: QueryResponseCache) => INetwork): Environment => {
  // Ten minutes: an entry is removed once the page has hydrated, long before that.
  const cache = new QueryResponseCache({ size: 10, ttl: 10 * 60_000 });
  const config: RelayConfig = {
    isServer,
    network: network(cache),
    store: new Store(new RecordSource()),
    deferDeduplicatedFields: true,
  };
  const environment = new Environment(config);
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

/**
 * A browser environment over `url`: what clientEnvironment makes, and what a test makes over the
 * served /graphql, with its own `fetch`.
 */
export const createBrowserEnvironment = (options: {
  readonly url: string;
  readonly fetch?: typeof fetch | undefined;
  /** What a documentId the server no longer trusts does (the browser: reload once). */
  readonly onStaleDocument?: (() => boolean) | undefined;
}): Environment =>
  make(false, (cache) =>
    Network.create(
      createFetch({
        url: options.url,
        cache,
        fetch: options.fetch,
        onStaleDocument: options.onStaleDocument,
        // A failed fragment is a field error the component reads; this logs a failed stream too.
        onFailure: (failure) => {
          // oxlint-disable-next-line no-console -- the browser's console is where it is seen.
          console.error(`@${failure.label} at ${failure.path.join(".")} failed`, failure.errors);
        },
      }),
      createSubscribe({ url: options.url, onStaleDocument: options.onStaleDocument }),
    ),
  );

let browser: Environment | undefined;

/** The browser's one environment, over /graphql. */
export const clientEnvironment = (): Environment =>
  (browser ??= createBrowserEnvironment({
    url: "/graphql",
    // A page from before a deploy: load it again, once, from the new build (app/reload.ts).
    onStaleDocument: reloadForStaleBuild,
  }));
