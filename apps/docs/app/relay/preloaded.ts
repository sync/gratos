// The SSR contract (docs/plan.html, "The SSR contract"). A route's server loader runs its query
// in process (preload), waits for every payload, @defer and @stream included, and returns them
// converted, as one array. The route component puts them into its environment's response cache
// and loads the query from there (usePreloaded), so the server render and the hydration read the
// same payloads and the browser fetches nothing; once hydrated, the entry is removed. On client
// navigation, the route's clientLoader calls loadQuery over /graphql instead.
import { useEffect, useMemo } from "react";
import { loadQuery, useRelayEnvironment } from "react-relay";
import type { GraphQLTaggedNode, PreloadedQuery } from "react-relay";
import type { RouterContextProvider } from "react-router";
import { getRequest } from "relay-runtime";
import type { GraphQLSingularResponse, OperationType, VariablesOf } from "relay-runtime";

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

/** What a clientLoader returns: the query, loading over /graphql. */
export interface Loading<T extends OperationType> {
  readonly ref: PreloadedQuery<T>;
}

export type QueryData<T extends OperationType> = Preloaded<T> | Loading<T>;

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

/** The route's query: loaded from its server loader's payloads, or the clientLoader's. */
export const usePreloaded = <T extends OperationType>(
  query: GraphQLTaggedNode,
  data: QueryData<T>,
): PreloadedQuery<T> => {
  const environment = useRelayEnvironment();
  const ref = useMemo(() => {
    if ("ref" in data) {
      return data.ref;
    }
    const { key, variables, payloads } = data.preloaded;
    cacheOf(environment).set(key, variables, [...payloads]);
    return loadQuery<T>(environment, query, variables, { fetchPolicy: "network-only" });
  }, [environment, query, data]);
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

/**
 * Whether the preloaded query found its root `field`: false when the initial payload's data
 * holds null there (a page with no such slug), so the loader can answer a 404.
 */
export const found = <T extends OperationType>(preloaded: Preloaded<T>, field: string): boolean => {
  const data = preloaded.preloaded.payloads[0]?.data;
  return typeof data === "object" && data !== null && field in data && data[field] !== null;
};

/** Whether the query's first payload carries errors: a failed lookup, not an absent record. */
export const failed = <T extends OperationType>(preloaded: Preloaded<T>): boolean => {
  const first = preloaded.preloaded.payloads[0];
  return first !== undefined && "errors" in first && (first.errors?.length ?? 0) > 0;
};
