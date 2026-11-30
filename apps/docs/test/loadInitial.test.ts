// The clientLoaders' wait (app/relay/preloaded.ts, loadInitial), on a real Relay environment over
// the app's fetch function and the served /graphql: it resolves once the initial payload is in the
// store, while the deferred and streamed parts keep arriving, and makes one request for all of
// it, however many times the query's source is read after. A query whose data is in the store
// resolves at once, with no request; one whose initial payload carried errors is fetched again.
import {
  createOperationDescriptor,
  Environment,
  getRequest,
  Network,
  RecordSource,
  Store,
} from "relay-runtime";
import type { GraphQLTaggedNode, Variables } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { RelayConfig } from "../app/relay/environment.ts";
import { createFetch } from "../app/relay/fetchGraphQL.ts";
import { failed, found, loadInitial } from "../app/relay/preloaded.ts";
import demoQuery from "../src/generated/relay/demoQuery.graphql.ts";
import type { demoQuery as DemoQuery } from "../src/generated/relay/demoQuery.graphql.ts";
import homeQuery from "../src/generated/relay/homeQuery.graphql.ts";
import type { homeQuery as HomeQuery } from "../src/generated/relay/homeQuery.graphql.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";
import type { pageQuery as PageQuery } from "../src/generated/relay/pageQuery.graphql.ts";
import { serve, TEST_DELAYS } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

let served: Served;

beforeAll(async () => {
  served = await serve({ delays: TEST_DELAYS });
});

afterAll(async () => {
  await served.close();
});

/** A browser-like environment over the served /graphql, counting the requests it makes. */
const environmentOver = (doFetch: typeof fetch = globalThis.fetch) => {
  const requests = { count: 0 };
  const counting: typeof fetch = (input, init) => {
    requests.count += 1;
    return doFetch(input, init);
  };
  const config: RelayConfig = {
    network: Network.create(createFetch({ url: `${served.origin}/graphql`, fetch: counting })),
    store: new Store(new RecordSource()),
    deferDeduplicatedFields: true,
  };
  return { environment: new Environment(config), requests };
};

/** Whether the query's operation is still in flight. */
const inFlight = (environment: Environment, query: GraphQLTaggedNode, variables: Variables) =>
  environment.isRequestActive(
    createOperationDescriptor(getRequest(query), variables).request.identifier,
  );

/** A complete homeQuery result, with an error: Relay stores it, and it is available. */
const failing: typeof fetch = async () =>
  new Response(
    JSON.stringify({
      data: { navigation: [], changelog: { edges: [] } },
      errors: [{ message: "The changelog could not be read." }],
    }),
    { headers: { "content-type": "application/json" } },
  );

describe("loadInitial", () => {
  it("resolves at the initial payload, while the deferred and streamed parts keep arriving, over one request", async () => {
    const { environment, requests } = environmentOver();
    const variables = { slug: "relay" };
    const loaded = await loadInitial<DemoQuery>(
      environment,
      demoQuery,
      variables,
      new AbortController().signal,
    );
    // The initial payload is in the store: the page's title, its sections not yet streamed.
    expect(loaded.initial.data).toMatchObject({ demoPage: { title: "Relay", sections: [] } });
    expect(inFlight(environment, demoQuery, variables)).toBe(true);
    const { source } = loaded.ref;
    expect(source).toBeDefined();
    // Reading the source again (usePreloadedQuery does) replays it, and the rest arrives.
    const payloads = await new Promise<number>((resolve, reject) => {
      let count = 0;
      source?.subscribe({
        next: () => {
          count += 1;
        },
        error: reject,
        complete: () => {
          resolve(count);
        },
      });
    });
    expect(payloads).toBeGreaterThan(1);
    expect(inFlight(environment, demoQuery, variables)).toBe(false);
    expect(requests.count).toBe(1);
    loaded.ref.dispose();
  });

  it("serves a query whose data is in the store at once, with no request", async () => {
    const { environment, requests } = environmentOver();
    const variables = { slug: "relay" };
    const signal = new AbortController().signal;
    const first = await loadInitial<PageQuery>(environment, pageQuery, variables, signal);
    await new Promise<void>((resolve, reject) => {
      first.ref.source?.subscribe({ error: reject, complete: resolve });
    });
    // The page was left: its query is released, but kept in the store's release buffer.
    first.ref.dispose();
    const again = await loadInitial<PageQuery>(environment, pageQuery, variables, signal);
    expect(again.ref.source).toBeUndefined();
    expect(requests.count).toBe(1);
    expect(found(again, "page")).toBe(true);
    again.ref.dispose();
  });

  it("gives what a 404 needs: an absent page is not found, and did not fail", async () => {
    const { environment } = environmentOver();
    const loaded = await loadInitial<PageQuery>(
      environment,
      pageQuery,
      { slug: "no-such-page" },
      new AbortController().signal,
    );
    expect(found(loaded, "page")).toBe(false);
    expect(failed(loaded)).toBe(false);
    loaded.ref.dispose();
  });

  it("rejects when the request fails before its initial payload", async () => {
    const { environment } = environmentOver(() => Promise.reject(new Error("offline")));
    await expect(
      loadInitial<HomeQuery>(environment, homeQuery, {}, new AbortController().signal),
    ).rejects.toThrow("offline");
  });

  it("rejects when the navigation is aborted, and cancels the request", async () => {
    const aborted: Array<boolean> = [];
    const { environment } = environmentOver(async (input, init) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => {
        aborted.push(true);
      });
      return fetch(input, init);
    });
    const controller = new AbortController();
    const loading = loadInitial<DemoQuery>(
      environment,
      demoQuery,
      { slug: "relay" },
      controller.signal,
    );
    controller.abort(new Error("navigated away"));
    await expect(loading).rejects.toThrow("navigated away");
    expect(aborted).toEqual([true]);
  });

  it("fetches a query again after its initial payload carried errors", async () => {
    const { environment, requests } = environmentOver(failing);
    const signal = new AbortController().signal;
    const first = await loadInitial<HomeQuery>(environment, homeQuery, {}, signal);
    expect(failed(first)).toBe(true);
    first.ref.dispose();
    const again = await loadInitial<HomeQuery>(environment, homeQuery, {}, signal);
    expect(again.ref.source).toBeDefined();
    expect(requests.count).toBe(2);
    again.ref.dispose();
  });
});
