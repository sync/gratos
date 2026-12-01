// Old tabs after a deploy (docs/plan.html D8; app/reload.ts): the page loads again once per
// build, never when the guard has seen its build reload already or storage is blocked; a retired
// documentId reaches onStaleDocument from the fetch function and nothing reaches Relay once it
// reloads; and a navigation knows which route chunks it would load that the page lacks. The
// browser test (e2e/deploy.spec.ts) runs the whole thing between two builds.
import { getRequest } from "relay-runtime";
import type { GraphQLResponse } from "relay-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createFetch } from "../app/relay/fetchGraphQL.ts";
import {
  freshHref,
  isStaleDocument,
  missingModules,
  RELOAD_KEY,
  RELOAD_PARAM,
  reloadOnceWith,
  STALE_DOCUMENT,
  withoutReloadParam,
} from "../app/reload.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";

/** A Storage over a Map, or one that throws (blocked). */
const storage = (blocked = false) => {
  const values = new Map<string, string>();
  return {
    values,
    storage: () => {
      if (blocked) {
        throw new DOMException("blocked", "SecurityError");
      }
      return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
      };
    },
  };
};

const reloader = (version: { current: string }, store = storage()) => {
  const loads: Array<string> = [];
  const reload = reloadOnceWith({
    storage: store.storage,
    version: () => version.current,
    load: (href) => {
      loads.push(href);
    },
  });
  return { reload, loads, store };
};

describe("reloadOnce", () => {
  it("loads the page once per build, and again only for a later build", () => {
    const version = { current: "build-a" };
    const { reload, loads, store } = reloader(version);
    expect(reload("https://gratos.dev/changelog")).toBe(true);
    expect(store.values.get(RELOAD_KEY)).toBe("build-a");
    // The reload brought build A back (another instance during the overlap): no second one.
    expect(reload("https://gratos.dev/changelog")).toBe(false);
    expect(reload("https://gratos.dev/docs/relay")).toBe(false);
    // A page of build B, for a later deploy, may reload.
    version.current = "build-b";
    expect(reload("https://gratos.dev/docs/relay")).toBe(true);
    expect(loads).toEqual(["https://gratos.dev/changelog", "https://gratos.dev/docs/relay"]);
  });

  it("never reloads when storage is blocked, so it cannot loop", () => {
    const { reload, loads } = reloader({ current: "build-a" }, storage(true));
    expect(reload("https://gratos.dev/")).toBe(false);
    expect(reload("https://gratos.dev/")).toBe(false);
    expect(loads).toEqual([]);
  });
});

describe("a fresh document load", () => {
  it("adds a token no HTTP cache holds, and the client removes it before it hydrates", () => {
    const href = freshHref("https://gratos.dev/search?q=relay#results", "k1");
    expect(href).toBe(`https://gratos.dev/search?q=relay&${RELOAD_PARAM}=k1#results`);
    expect(freshHref("https://gratos.dev/changelog")).not.toBe(
      freshHref("https://gratos.dev/changelog", "earlier"),
    );
    expect(withoutReloadParam(href)).toBe("/search?q=relay#results");
    expect(withoutReloadParam(freshHref("https://gratos.dev/changelog", "k2"))).toBe("/changelog");
    // An address without it is left alone.
    expect(withoutReloadParam("https://gratos.dev/search?q=relay")).toBeUndefined();
  });
});

describe("isStaleDocument", () => {
  it("is true only for a payload whose errors carry PERSISTED_DOCUMENT_NOT_FOUND", () => {
    expect(
      isStaleDocument({ errors: [{ message: "x", extensions: { code: STALE_DOCUMENT } }] }),
    ).toBe(true);
    expect(
      isStaleDocument({
        errors: [{ message: "x", extensions: { code: "PERSISTED_DOCUMENT_REQUIRED" } }],
      }),
    ).toBe(false);
    expect(isStaleDocument({ data: { a: 1 } })).toBe(false);
    expect(isStaleDocument(null)).toBe(false);
  });
});

/** gratos-server's answer to a documentId it no longer trusts. */
const notFound = () =>
  Promise.resolve(
    new Response(
      JSON.stringify({
        errors: [{ message: "Unknown documentId.", extensions: { code: STALE_DOCUMENT } }],
      }),
      { status: 200, headers: { "content-type": "application/graphql-response+json" } },
    ),
  );

describe("the fetch function and a retired documentId", () => {
  const { params } = getRequest(searchQuery);
  const run = (onStaleDocument: () => boolean) => {
    const received: Array<GraphQLResponse> = [];
    const state = { completed: false, error: undefined as Error | undefined };
    createFetch({ url: "/graphql", fetch: notFound, onStaleDocument })(params, {
      query: "relay",
    }).subscribe({
      next: (payload) => {
        received.push(payload);
      },
      complete: () => {
        state.completed = true;
      },
      error: (error: Error) => {
        state.error = error;
      },
    });
    return { received, state };
  };

  it("reloads, and nothing reaches Relay", async () => {
    let reloads = 0;
    const { received, state } = run(() => {
      reloads += 1;
      return true;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(reloads).toBe(1);
    expect(received).toEqual([]);
    expect(state).toEqual({ completed: false, error: undefined });
  });

  it("hands the error to Relay when the guard forbids a reload", async () => {
    const { received, state } = run(() => false);
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(received).toHaveLength(1);
    expect(state.completed).toBe(true);
  });
});

describe("missingModules", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("names the chunks of the routes a path matches that the page has not loaded", () => {
    vi.stubGlobal("window", {
      __reactRouterManifest: {
        version: "build-a",
        routes: {
          root: { id: "root", path: "", module: "/assets/root-1.js" },
          "routes/home": {
            id: "routes/home",
            parentId: "root",
            index: true,
            module: "/assets/home-1.js",
          },
          "routes/page": {
            id: "routes/page",
            parentId: "root",
            path: "docs/:slug",
            module: "/assets/page-1.js",
            clientLoaderModule: "/assets/page-client-loader-1.js",
          },
          "routes/changelog": {
            id: "routes/changelog",
            parentId: "root",
            path: "changelog",
            module: "/assets/changelog-1.js",
          },
        },
      },
      __reactRouterRouteModules: { root: {}, "routes/home": {} },
    });
    expect(missingModules("/docs/relay")).toEqual([
      "/assets/page-1.js",
      "/assets/page-client-loader-1.js",
    ]);
    expect(missingModules("/changelog")).toEqual(["/assets/changelog-1.js"]);
    // Loaded already, or not a route React Router knows yet (it discovers those itself).
    expect(missingModules("/")).toEqual([]);
    expect(missingModules("/nowhere/at/all")).toEqual([]);
  });
});
