// Persisted queries (docs/plan.html D1): relay-compiler persists every operation into
// src/generated/persisted-documents.json, the server runs only those documents
// (trustedDocuments()), and the app sends each operation's id, never its text. The map is
// rebuilt from scratch on every compile (scripts/persisted-documents.ts, then
// `relay-compiler --repersist`): a removed operation's id is refused afterwards, while an
// unchanged operation keeps its id. That last check compiles a copy of the app in a temp
// directory, so the repo's generated files are never touched.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Effect, Layer } from "effect";
import type { Context } from "effect";
import { RouterContextProvider } from "react-router";
import { getRequest } from "relay-runtime";
import type { GraphQLResponse, Observable, RequestParameters } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { graphqlContext } from "../app/context.ts";
import { createSubscribe } from "../app/relay/eventStream.ts";
import { createFetch } from "../app/relay/fetchGraphQL.ts";
import { preload } from "../app/relay/preloaded.ts";
import liveTickSubscription from "../src/generated/relay/liveTickSubscription.graphql.ts";
import changelogEntriesPaginationQuery from "../src/generated/relay/changelogEntriesPaginationQuery.graphql.ts";
import changelogQuery from "../src/generated/relay/changelogQuery.graphql.ts";
import demoQuery from "../src/generated/relay/demoQuery.graphql.ts";
import homeQuery from "../src/generated/relay/homeQuery.graphql.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";
import { getSchema } from "../src/generated/schema.ts";
import { makeServer } from "../src/graphql.ts";
import type { Services } from "../src/graphql.ts";
import { persistedDocuments } from "../src/host/persisted.ts";
import { Content } from "../src/services/Content.ts";
import { Pages } from "../src/services/Pages.ts";
import { servicesWith } from "../src/host/app.ts";
import { serve, TEST_DELAYS } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const appDir = new URL("../", import.meta.url);

/** One of the app's operations, with the variables it is sent here with. */
interface Operation {
  readonly params: RequestParameters;
  readonly variables: Readonly<Record<string, string | number>>;
}

const PAGE: Operation = { params: getRequest(demoQuery).params, variables: { slug: "relay" } };
const TICK: Operation = {
  params: getRequest(liveTickSubscription).params,
  variables: { count: 2, everyMs: 50 },
};
/** Every operation of the app: a new one must be added here, or the first test fails. */
const OPERATIONS: ReadonlyArray<Operation> = [
  PAGE,
  TICK,
  { params: getRequest(homeQuery).params, variables: {} },
  { params: getRequest(pageQuery).params, variables: { slug: "relay" } },
  { params: getRequest(changelogQuery).params, variables: { first: 10 } },
  { params: getRequest(changelogEntriesPaginationQuery).params, variables: { first: 1 } },
  { params: getRequest(searchQuery).params, variables: { query: "relay" } },
  { params: getRequest(searchPaletteSubscription).params, variables: { query: "relay" } },
];

/** An operation's persisted id (every artifact has one: the first test checks it). */
const idOf = ({ params }: Operation): string => params.id ?? "";

/** What each kind of operation accepts. */
const acceptOf = (params: RequestParameters): string =>
  params.operationKind === "subscription"
    ? "text/event-stream"
    : "multipart/mixed; deferSpec=20220824, application/json";

const post = (origin: string, body: unknown, accept: string) =>
  fetch(`${origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept },
    body: JSON.stringify(body),
  });

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

describe("the persisted map", () => {
  it("holds exactly the app's operations, by the ids their artifacts carry", () => {
    const documents = persistedDocuments();
    expect(Object.keys(documents).toSorted()).toEqual(OPERATIONS.map(idOf).toSorted());
    for (const operation of OPERATIONS) {
      // relay-compiler wrote the text into the map, and left none in the artifact.
      expect(operation.params.id).not.toBeNull();
      expect(operation.params.text).toBeNull();
      expect(documents[idOf(operation)]).toContain(operation.params.name);
    }
  });

  it.each(OPERATIONS.map((operation) => ({ name: operation.params.name, operation })))(
    "serves $name by its documentId",
    async ({ operation }) => {
      const { params, variables } = operation;
      const response = await post(
        served.origin,
        { documentId: params.id, operationName: params.name, variables },
        acceptOf(params),
      );
      expect(response.status).toBe(200);
      const text = await response.text();
      // Every part and event carries data, and none an error.
      expect(text).toContain('"data":');
      expect(text).not.toContain('"errors"');
      if (params.operationKind === "subscription") {
        expect(text).toContain("event: complete");
      }
    },
  );

  it("refuses an unknown id, and a query sent as text, even one the map holds", async () => {
    const unknown = await post(served.origin, { documentId: "0".repeat(64) }, "application/json");
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      errors: [{ extensions: { code: "PERSISTED_DOCUMENT_NOT_FOUND" } }],
    });
    const text = persistedDocuments()[idOf(PAGE)];
    const asText = await post(
      served.origin,
      { query: text, variables: PAGE.variables },
      "application/json",
    );
    expect(asText.status).toBe(400);
    expect(await asText.json()).toMatchObject({
      errors: [{ extensions: { code: "PERSISTED_DOCUMENT_REQUIRED" } }],
    });
  });
});

/** A fetch that records each request's JSON body, and answers with an empty stream. */
const recordingFetch = (contentType: string) => {
  const bodies: Array<unknown> = [];
  const doFetch = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    bodies.push(JSON.parse(String(init?.body)));
    return Promise.resolve(
      new Response(
        contentType === "text/event-stream"
          ? "event: complete\ndata:\n\n"
          : JSON.stringify({ data: { demoPage: null } }),
        { status: 200, headers: { "content-type": contentType } },
      ),
    );
  };
  return { bodies, doFetch };
};

/** Runs a Relay Observable to its end. */
const drain = (observable: Observable<GraphQLResponse>) =>
  new Promise<void>((resolve, reject) => {
    observable.subscribe({ complete: resolve, error: reject, next: () => {} });
  });

describe("the app sends no query text", () => {
  it("from the fetch function (client navigation)", async () => {
    const { bodies, doFetch } = recordingFetch("application/json");
    await drain(
      createFetch({ url: "/graphql", fetch: doFetch })(
        getRequest(demoQuery).params,
        PAGE.variables,
      ),
    );
    expect(bodies).toEqual([
      {
        documentId: idOf(PAGE),
        operationName: "demoQuery",
        variables: PAGE.variables,
      },
    ]);
  });

  it("from the subscribe function (SSE)", async () => {
    const { bodies, doFetch } = recordingFetch("text/event-stream");
    await drain(
      createSubscribe({ url: "/graphql", fetch: doFetch })(
        getRequest(liveTickSubscription).params,
        TICK.variables,
      ),
    );
    expect(bodies).toEqual([
      {
        documentId: idOf(TICK),
        operationName: "liveTickSubscription",
        variables: TICK.variables,
      },
    ]);
  });

  it("from the server loader's in-process query", async () => {
    const bodies: Array<unknown> = [];
    const context = new RouterContextProvider();
    context.set(graphqlContext, {
      execute: async (request, read) => {
        bodies.push(await request.json());
        return read(
          new Response(JSON.stringify({ data: { demoPage: null } }), {
            headers: { "content-type": "application/json" },
          }),
        );
      },
    });
    await preload(context, new Request("http://docs.test/demo/relay"), demoQuery, {
      slug: "relay",
    });
    expect(bodies).toEqual([
      {
        documentId: idOf(PAGE),
        operationName: "demoQuery",
        variables: { slug: "relay" },
      },
    ]);
  });

  it("fails an operation that has no persisted id, and sends nothing", async () => {
    const { bodies, doFetch } = recordingFetch("application/json");
    const unpersisted: RequestParameters = {
      cacheID: "unpersisted",
      id: null,
      text: 'query unpersisted { demoPage(slug: "relay") { title } }',
      name: "unpersisted",
      operationKind: "query",
      metadata: {},
    };
    await expect(
      drain(createFetch({ url: "/graphql", fetch: doFetch })(unpersisted, {})),
    ).rejects.toThrow("unpersisted has no persisted id");
    expect(bodies).toEqual([]);
  });
});

describe("the map is rebuilt from scratch on every compile", () => {
  it("refuses a removed operation's old id, and still resolves an unchanged one's", async () => {
    const copy = mkdtempSync(join(tmpdir(), "docs-persisted-"));
    try {
      // The app's sources, config, generated schema and artifacts, as they are in the repo.
      for (const path of ["app", "scripts", "src/generated", "relay.config.json"]) {
        cpSync(new URL(path, appDir), join(copy, path), { recursive: true });
      }
      symlinkSync(new URL("node_modules", appDir).pathname, join(copy, "node_modules"));
      const before = persistedDocuments();
      const tickId = idOf(TICK);
      const pageId = idOf(PAGE);
      expect(Object.keys(before)).toContain(tickId);

      // Remove the subscription's operation, then compile the way `pnpm relay` does, with the
      // other artifacts in place.
      rmSync(join(copy, "app/routes/live.tsx"));
      const relay = (args: ReadonlyArray<string>) =>
        execFileSync(join(copy, "node_modules/.bin/relay-compiler"), args, {
          cwd: copy,
          stdio: "pipe",
        });
      execFileSync(process.execPath, ["scripts/persisted-documents.ts"], { cwd: copy });
      relay(["--repersist"]);
      const after: Readonly<Record<string, string>> = JSON.parse(
        readFileSync(join(copy, "src/generated/persisted-documents.json"), "utf8"),
      );
      expect(Object.keys(after).toSorted()).toEqual(
        OPERATIONS.flatMap((operation) => (operation === TICK ? [] : [idOf(operation)])).toSorted(),
      );
      expect(after[pageId]).toBe(before[pageId]);
      // The read-only check agrees with the new artifacts.
      execFileSync(process.execPath, ["scripts/persisted-documents.ts", "--check"], {
        cwd: copy,
      });

      // A server on the rebuilt map: the old id is refused, the unchanged one resolves.
      const services: Context.Context<Services> = Effect.runSync(
        Effect.scoped(
          Layer.build(
            servicesWith({
              probe: false,
              content: Content.layer,
              pages: Pages.layerWith(TEST_DELAYS),
            }),
          ),
        ),
      );
      const server = makeServer(getSchema(), services, { documents: after });
      const removed = await server.handle(
        new Request("http://docs.test/graphql", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({
            documentId: tickId,
            variables: TICK.variables,
          }),
        }),
      );
      expect(await removed.text()).toContain("PERSISTED_DOCUMENT_NOT_FOUND");
      const kept = await server.handle(
        new Request("http://docs.test/graphql", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "multipart/mixed" },
          body: JSON.stringify({ documentId: pageId, variables: PAGE.variables }),
        }),
      );
      expect(kept.status).toBe(200);
      expect(await kept.text()).toContain('"title":"Relay"');

      // Without the empty map first, relay-compiler keeps the removed operation trusted.
      cpSync(
        new URL("src/generated/persisted-documents.json", appDir),
        join(copy, "src/generated/persisted-documents.json"),
      );
      relay(["--repersist"]);
      const merged: Readonly<Record<string, string>> = JSON.parse(
        readFileSync(join(copy, "src/generated/persisted-documents.json"), "utf8"),
      );
      expect(Object.keys(merged)).toContain(tickId);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});
