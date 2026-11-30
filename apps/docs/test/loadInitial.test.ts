// The clientLoaders' wait (app/relay/preloaded.ts, loadInitial), on the app's browser environment
// over the served /graphql: it resolves once the initial payload is in the store, while the
// deferred and streamed parts keep arriving, and makes one request for all of it, however many
// times the query's source is read after, and however many loads share it. A query whose last
// load completed cleanly (every payload, none with errors, no failed fragment or stream), client
// or server, resolves at once from the store, with no request; any other is fetched again. The
// wait is bounded, and a load is released when its navigation is aborted, or when its route has
// not taken it in time.
import { Predicate } from "effect";
import type { PreloadedQuery } from "react-relay";
import { commitLocalUpdate, createOperationDescriptor, getRequest } from "relay-runtime";
import type {
  Environment,
  GraphQLSingularResponse,
  GraphQLTaggedNode,
  OperationType,
  Variables,
} from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { cacheOf, createBrowserEnvironment } from "../app/relay/environment.ts";
import { cacheKeyOf } from "../app/relay/fetchGraphQL.ts";
import {
  failed,
  FIRST_PAYLOAD_TIMEOUT_MS,
  found,
  hydrate,
  loadInitial,
  queryFor,
  UNCLAIMED_RELEASE_MS,
} from "../app/relay/preloaded.ts";
import { PAGE_SIZE } from "../app/components/changelogEntries.tsx";
import changelogQuery from "../src/generated/relay/changelogQuery.graphql.ts";
import type { changelogQuery as ChangelogQuery } from "../src/generated/relay/changelogQuery.graphql.ts";
import fixtureArtifact from "../src/generated/relay-test/fixtureQuery.graphql.ts";
import type { fixtureQuery as FixtureQuery } from "../src/generated/relay-test/fixtureQuery.graphql.ts";
import homeQuery from "../src/generated/relay/homeQuery.graphql.ts";
import type { homeQuery as HomeQuery } from "../src/generated/relay/homeQuery.graphql.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";
import type { pageQuery as PageQuery } from "../src/generated/relay/pageQuery.graphql.ts";
import { failedStreamSchema } from "./support/failing.ts";
import { fixtureDocuments, fixtureSchema, persisted } from "./support/fixtures.ts";
import { preloadedOf } from "./support/html.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

/** D0's page query, on the fixture types (test/relay/fixture.ts), with an id the server trusts. */
const fixtureQuery = persisted(fixtureArtifact);
const documents = fixtureDocuments(fixtureArtifact);

let served: Served;

beforeAll(async () => {
  served = await serve({ schema: fixtureSchema(), documents });
});

afterAll(async () => {
  await served.close();
});

/** A browser-like environment over the served /graphql, counting the requests it makes. */
const environmentOver = (doFetch: typeof fetch = globalThis.fetch, origin = served.origin) => {
  const requests = { count: 0 };
  const counting: typeof fetch = (input, init) => {
    requests.count += 1;
    return doFetch(input, init);
  };
  const environment = createBrowserEnvironment({
    url: `${origin}/graphql`,
    fetch: counting,
  });
  return { environment, requests };
};

/** A fetch that records each request's abort, and answers from the served /graphql. */
const recordingAborts = () => {
  const aborted: Array<boolean> = [];
  const doFetch: typeof fetch = async (input, init) => {
    init?.signal?.addEventListener("abort", () => {
      aborted.push(true);
    });
    return fetch(input, init);
  };
  return { aborted, doFetch };
};

/**
 * A fetch whose response sends `data` as its initial payload, then stays open, with no timer,
 * until its request is aborted; it records each abort.
 */
const openAfterInitial = (data: unknown) => {
  const aborted: Array<boolean> = [];
  const doFetch: typeof fetch = async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            `\r\n---\r\ncontent-type: application/json\r\n\r\n${JSON.stringify({ data, hasNext: true })}\r\n---`,
          ),
        );
        init?.signal?.addEventListener("abort", () => {
          aborted.push(true);
          controller.error(new Error("aborted"));
        });
      },
    });
    return new Response(body, { headers: { "content-type": 'multipart/mixed; boundary="-"' } });
  };
  return { aborted, doFetch };
};

/** Waits for the query's whole response. */
const completion = <T extends OperationType>(ref: PreloadedQuery<T>) =>
  new Promise<void>((resolve, reject) => {
    ref.source?.subscribe({ error: reject, complete: resolve });
  });

/** The query's data in the store. */
const storedData = (environment: Environment, query: GraphQLTaggedNode, variables: Variables) =>
  environment.lookup(createOperationDescriptor(getRequest(query), variables).fragment).data;

/** Whether the query's operation is still in flight. */
const inFlight = (environment: Environment, query: GraphQLTaggedNode, variables: Variables) =>
  environment.isRequestActive(
    createOperationDescriptor(getRequest(query), variables).request.identifier,
  );

/** A complete homeQuery result, with an error: Relay stores it, and it is available. */
const failingHome = {
  data: { navigation: [], changelog: { edges: [] } },
  errors: [{ message: "The changelog could not be read." }],
};

const failing: typeof fetch = async () =>
  new Response(JSON.stringify(failingHome), { headers: { "content-type": "application/json" } });

/** Answers homeQuery with failingHome, and every other operation from the served /graphql. */
const failingHomeOnly: typeof fetch = async (input, init) =>
  typeof init?.body === "string" && init.body.includes('"operationName":"homeQuery"')
    ? failing(input, init)
    : fetch(input, init);

describe("loadInitial", () => {
  it("resolves at the initial payload, while the deferred and streamed parts keep arriving, over one request", async () => {
    const { environment, requests } = environmentOver();
    const variables = { slug: "relay" };
    const loaded = await loadInitial<FixtureQuery>(
      environment,
      fixtureQuery,
      variables,
      new AbortController().signal,
    );
    // The initial payload is in the store: the page's title, its sections not yet streamed.
    expect(loaded.initial.data).toMatchObject({ fixturePage: { title: "Relay", sections: [] } });
    expect(inFlight(environment, fixtureQuery, variables)).toBe(true);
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
    expect(inFlight(environment, fixtureQuery, variables)).toBe(false);
    expect(requests.count).toBe(1);
    loaded.ref.dispose();
  });

  it("serves a query whose last load completed cleanly from the store, at once, with no request", async () => {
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
    const { aborted, doFetch } = recordingAborts();
    const { environment } = environmentOver(doFetch);
    const controller = new AbortController();
    const loading = loadInitial<FixtureQuery>(
      environment,
      fixtureQuery,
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

  it("fetches a query again, whole, after a load of it was left before its stream completed", async () => {
    const { environment, requests } = environmentOver();
    const variables = { slug: "relay" };
    const signal = new AbortController().signal;
    const first = await loadInitial<FixtureQuery>(environment, fixtureQuery, variables, signal);
    // The page is left mid-stream, once Relay calls its partial data available (the deferred
    // reading time is in, some sections are not).
    const operation = createOperationDescriptor(getRequest(fixtureQuery), variables);
    await new Promise<void>((resolve, reject) => {
      first.ref.source?.subscribe({
        next: () => {
          if (environment.check(operation).status === "available") {
            resolve();
          }
        },
        error: reject,
        complete: () => {
          reject(new Error("The stream completed before the page was left."));
        },
      });
    });
    first.ref.dispose();
    expect(inFlight(environment, fixtureQuery, variables)).toBe(false);
    const again = await loadInitial<FixtureQuery>(environment, fixtureQuery, variables, signal);
    expect(again.ref.source).toBeDefined();
    expect(requests.count).toBe(2);
    await completion(again.ref);
    // Every section, as a load that was never left gets them.
    const whole = environmentOver().environment;
    const reference = await loadInitial<FixtureQuery>(whole, fixtureQuery, variables, signal);
    await completion(reference.ref);
    const sections = storedData(whole, fixtureQuery, variables)?.["fixturePage"];
    expect(sections).toMatchObject({ sections: expect.any(Array) });
    expect(storedData(environment, fixtureQuery, variables)?.["fixturePage"]).toEqual(sections);
    again.ref.dispose();
    reference.ref.dispose();
  });

  it("serves a cleanly loaded query from the store after another query failed", async () => {
    const { environment, requests } = environmentOver(failingHomeOnly);
    const signal = new AbortController().signal;
    const page = await loadInitial<PageQuery>(environment, pageQuery, { slug: "relay" }, signal);
    await completion(page.ref);
    page.ref.dispose();
    const home = await loadInitial<HomeQuery>(environment, homeQuery, {}, signal);
    expect(failed(home)).toBe(true);
    home.ref.dispose();
    const again = await loadInitial<PageQuery>(environment, pageQuery, { slug: "relay" }, signal);
    expect(again.ref.source).toBeUndefined();
    expect(requests.count).toBe(2);
    again.ref.dispose();
  });

  it("fetches a hydrated query again when its payloads carried errors", async () => {
    const { environment, requests } = environmentOver();
    const preloaded = {
      key: cacheKeyOf(getRequest(homeQuery).params),
      variables: {},
      payloads: [failingHome],
      hadFailures: false,
    };
    const hydrated = hydrate<HomeQuery>(environment, homeQuery, preloaded);
    // Hydrated: usePreloaded clears the response cache, and the page is left.
    cacheOf(environment).clear();
    hydrated.dispose();
    const again = await loadInitial<HomeQuery>(
      environment,
      homeQuery,
      {},
      new AbortController().signal,
    );
    expect(again.ref.source).toBeDefined();
    expect(requests.count).toBe(1);
    again.ref.dispose();
  });

  it("cancels the request two loads of one query share once both are released", async () => {
    const { aborted, doFetch } = recordingAborts();
    const { environment, requests } = environmentOver(doFetch);
    const variables = { slug: "relay" };
    const signal = new AbortController().signal;
    const [first, second] = await Promise.all([
      loadInitial<FixtureQuery>(environment, fixtureQuery, variables, signal),
      loadInitial<FixtureQuery>(environment, fixtureQuery, variables, signal),
    ]);
    expect(requests.count).toBe(1);
    first.ref.dispose();
    // The other load still reads it.
    expect(aborted).toEqual([]);
    second.ref.dispose();
    expect(aborted).toEqual([true]);
    expect(inFlight(environment, fixtureQuery, variables)).toBe(false);
  });

  it("releases a loaded query whose navigation is aborted before the route takes it", async () => {
    const { aborted, doFetch } = recordingAborts();
    const { environment } = environmentOver(doFetch);
    const controller = new AbortController();
    const loaded = await loadInitial<FixtureQuery>(
      environment,
      fixtureQuery,
      { slug: "relay" },
      controller.signal,
    );
    controller.abort(new Error("navigated away"));
    expect(aborted).toEqual([true]);
    expect(loaded.ref.isDisposed).toBe(true);
  });

  it("keeps a query the route took when its navigation's signal aborts after", async () => {
    const { aborted, doFetch } = recordingAborts();
    const { environment } = environmentOver(doFetch);
    const controller = new AbortController();
    const loaded = await loadInitial<FixtureQuery>(
      environment,
      fixtureQuery,
      { slug: "relay" },
      controller.signal,
    );
    loaded.claim();
    controller.abort(new Error("too late"));
    expect(aborted).toEqual([]);
    loaded.ref.dispose();
    expect(aborted).toEqual([true]);
  });

  it("rejects, and cancels the request, when no payload arrives in time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const aborted: Array<boolean> = [];
      // A connection that stays open without a payload.
      const { environment } = environmentOver(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted.push(true);
              reject(new Error("aborted"));
            });
          }),
      );
      const loading = loadInitial<HomeQuery>(
        environment,
        homeQuery,
        {},
        new AbortController().signal,
      );
      let settled = false;
      const settle = () => {
        settled = true;
      };
      loading.then(settle, settle);
      await vi.advanceTimersByTimeAsync(FIRST_PAYLOAD_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(loading).rejects.toThrow(/no payload/);
      expect(aborted).toEqual([true]);
    } finally {
      vi.useRealTimers();
    }
  });
});

/** Whether a value the document serialized is a Relay payload: it has data or errors. */
const isPayload = (value: unknown): value is GraphQLSingularResponse =>
  Predicate.hasProperty(value, "data") || Predicate.hasProperty(value, "errors");

/** A payload the document serialized, as JSON text, read back. */
const payloadOf = (text: string): GraphQLSingularResponse => {
  const value: unknown = JSON.parse(text);
  if (!isPayload(value)) {
    throw new Error(`Not a payload: ${text}`);
  }
  return value;
};

describe("a loaded query its route has not taken", () => {
  // React Router may replace a loader's result before its route commits: that route never takes
  // the query, and the navigation's signal is not aborted.
  const home = { navigation: [], changelog: { edges: [] } };

  it("is released, and its request cancelled, UNCLAIMED_RELEASE_MS after it loaded", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { aborted, doFetch } = openAfterInitial(home);
      const { environment } = environmentOver(doFetch);
      const loaded = await loadInitial<HomeQuery>(
        environment,
        homeQuery,
        {},
        new AbortController().signal,
      );
      await vi.advanceTimersByTimeAsync(UNCLAIMED_RELEASE_MS - 1);
      expect(loaded.ref.isDisposed).toBe(false);
      expect(aborted).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(loaded.ref.isDisposed).toBe(true);
      expect(aborted).toEqual([true]);
      expect(inFlight(environment, homeQuery, {})).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is kept once its route took it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { aborted, doFetch } = openAfterInitial(home);
      const { environment } = environmentOver(doFetch);
      const loaded = await loadInitial<HomeQuery>(
        environment,
        homeQuery,
        {},
        new AbortController().signal,
      );
      loaded.claim();
      await vi.advanceTimersByTimeAsync(UNCLAIMED_RELEASE_MS);
      expect(loaded.ref.isDisposed).toBe(false);
      expect(aborted).toEqual([]);
      expect(inFlight(environment, homeQuery, {})).toBe(true);
      loaded.ref.dispose();
      expect(aborted).toEqual([true]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a query released before its route rendered", () => {
  it("is loaded again when the route renders, not read disposed", async () => {
    const { environment, requests } = environmentOver();
    const loaded = await loadInitial<HomeQuery>(
      environment,
      homeQuery,
      {},
      new AbortController().signal,
    );
    await completion(loaded.ref);
    // The route's chunk took longer than UNCLAIMED_RELEASE_MS: the query was released.
    loaded.ref.dispose();
    const ref = queryFor<HomeQuery>(environment, homeQuery, loaded);
    expect(ref).not.toBe(loaded.ref);
    expect(ref.isDisposed).toBe(false);
    // It completed cleanly and its data is still in the store: served from it, with no request.
    expect(ref.source).toBeUndefined();
    expect(requests.count).toBe(1);
    ref.dispose();
  });

  it("is reloaded through the tracked load, so a failed reload is not served from the store", async () => {
    let failNow = false;
    const { environment, requests } = environmentOver((input, init) =>
      failNow ? failing(input, init) : fetch(input, init),
    );
    const loaded = await loadInitial<HomeQuery>(
      environment,
      homeQuery,
      {},
      new AbortController().signal,
    );
    await completion(loaded.ref);
    loaded.ref.dispose();
    // Its data is gone from the store (as if collected), so the reload goes to the network, and
    // answers with errors: the operation must not count as cleanly completed.
    commitLocalUpdate(environment, (store) => {
      store.invalidateStore();
    });
    failNow = true;
    const reloaded = queryFor<HomeQuery>(environment, homeQuery, loaded);
    await completion(reloaded);
    reloaded.dispose();
    const before = requests.count;
    const again = await loadInitial<HomeQuery>(
      environment,
      homeQuery,
      {},
      new AbortController().signal,
    );
    expect(requests.count).toBe(before + 1);
    again.ref.dispose();
  });

  it("is the clientLoader's own query while it is held", async () => {
    const { environment } = environmentOver();
    const loaded = await loadInitial<HomeQuery>(
      environment,
      homeQuery,
      {},
      new AbortController().signal,
    );
    expect(queryFor<HomeQuery>(environment, homeQuery, loaded)).toBe(loaded.ref);
    loaded.ref.dispose();
  });
});

describe("a query whose stream failed mid-way", () => {
  // Served with the second section's heading failing, and the changelog's third edge: each
  // stream fails there, and the response still ends (hasNext: false), its list holding the items
  // before it.
  let failing: Served;

  beforeAll(async () => {
    failing = await serve({ schema: failedStreamSchema(), documents });
  });

  afterAll(async () => {
    await failing.close();
  });

  const variables = { slug: "relay" };
  const signal = new AbortController().signal;

  it("is fetched again after a client load", async () => {
    const { environment, requests } = environmentOver(globalThis.fetch, failing.origin);
    const first = await loadInitial<FixtureQuery>(environment, fixtureQuery, variables, signal);
    await completion(first.ref);
    first.ref.dispose();
    const again = await loadInitial<FixtureQuery>(environment, fixtureQuery, variables, signal);
    expect(again.ref.source).toBeDefined();
    expect(requests.count).toBe(2);
    again.ref.dispose();
  });

  it("is fetched again after its server-rendered page hydrated", async () => {
    // The changelog: its entries are streamed (@stream_connection), and the stream fails.
    const response = await fetch(`${failing.origin}/changelog`);
    expect(response.status).toBe(200);
    const preloaded = await preloadedOf(await response.text(), "routes/changelog");
    expect(preloaded.hadFailures).toBe(true);
    const { environment, requests } = environmentOver(globalThis.fetch, failing.origin);
    const changelogVariables = { first: PAGE_SIZE };
    const hydrated = hydrate<ChangelogQuery>(environment, changelogQuery, {
      key: preloaded.key,
      variables: changelogVariables,
      payloads: preloaded.payloads.map(payloadOf),
      hadFailures: preloaded.hadFailures,
    });
    await completion(hydrated);
    // Hydrated: usePreloaded clears the response cache, and the page is left.
    cacheOf(environment).clear();
    hydrated.dispose();
    const again = await loadInitial<ChangelogQuery>(
      environment,
      changelogQuery,
      changelogVariables,
      signal,
    );
    expect(again.ref.source).toBeDefined();
    expect(requests.count).toBe(1);
    again.ref.dispose();
  });
});
