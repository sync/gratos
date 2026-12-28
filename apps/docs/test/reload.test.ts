// Old tabs after a deploy (docs/plan.html D8; app/reload.ts): the page loads again once per
// build, never when the guard has seen its build reload already or storage is blocked; a retired
// documentId reaches onStaleDocument from the fetch function and nothing reaches Relay once it
// reloads; a navigation knows which route chunks it would load that the page lacks, and only the
// latest navigation acts on its imports. The browser test (e2e/deploy.spec.ts) runs the whole
// thing between two builds.
import { getRequest } from "relay-runtime";
import type { GraphQLResponse } from "relay-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";

import { missingModules } from "../app/host.ts";
import { createFetch } from "../app/relay/fetchGraphQL.ts";
import {
  freshHref,
  isStaleDocument,
  navigationGuard,
  RELOAD_KEY,
  RELOAD_PARAM,
  RELOADED_BUILDS_KEPT,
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
    expect(store.values.get(RELOAD_KEY)).toBe('["build-a"]');
    // The reload brought build A back (another instance during the overlap): no second one.
    expect(reload("https://gratos.dev/changelog")).toBe(false);
    expect(reload("https://gratos.dev/docs/relay")).toBe(false);
    // A page of build B, for a later deploy, may reload.
    version.current = "build-b";
    expect(reload("https://gratos.dev/docs/relay")).toBe(true);
    expect(loads).toEqual(["https://gratos.dev/changelog", "https://gratos.dev/docs/relay"]);
  });

  it("never reloads a build twice in a session, even after another build's reload", () => {
    // A overlaps B during a deploy: the page reloads on A, lands on B, and B's reload brings A
    // back (or the page and /graphql answer from different builds).
    const version = { current: "build-a" };
    const { reload, loads } = reloader(version);
    expect(reload("https://gratos.dev/a")).toBe(true);
    version.current = "build-b";
    expect(reload("https://gratos.dev/b")).toBe(true);
    version.current = "build-a";
    expect(reload("https://gratos.dev/a-again")).toBe(false);
    version.current = "build-b";
    expect(reload("https://gratos.dev/b-again")).toBe(false);
    expect(loads).toEqual(["https://gratos.dev/a", "https://gratos.dev/b"]);
  });

  it("remembers the last builds only, and reads what it cannot parse as none", () => {
    const version = { current: "build-0" };
    const { reload, store } = reloader(version);
    for (let index = 0; index < RELOADED_BUILDS_KEPT + 1; index += 1) {
      version.current = `build-${index}`;
      expect(reload("https://gratos.dev/")).toBe(true);
    }
    const kept: unknown = JSON.parse(store.values.get(RELOAD_KEY) ?? "null");
    expect(kept).toHaveLength(RELOADED_BUILDS_KEPT);
    // The oldest fell out: it may reload again; the newest may not.
    version.current = "build-0";
    expect(reload("https://gratos.dev/")).toBe(true);
    expect(reload("https://gratos.dev/")).toBe(false);
    // An entry from an older page (a bare version) or garbage counts as nothing reloaded.
    for (const stored of ["build-x", "{", '{"a":1}', "[1,2]"]) {
      store.values.set(RELOAD_KEY, stored);
      version.current = "build-x";
      expect(reload("https://gratos.dev/"), stored).toBe(stored !== "build-x");
    }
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
    // Loaded already, or no route at all.
    expect(missingModules("/")).toEqual([]);
    expect(missingModules("/nowhere/at/all")).toEqual([]);
  });
});

/** What React Router's navigate gives its instrumentation once a navigation ran. */
const ran = { status: "success", error: undefined, meta: undefined } as const;

/** Lets every settled promise's continuation run. */
const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 5);
  });

/**
 * A guard whose imports `imports` answers, by URL, recording document loads and started
 * navigations. `pop()` is a native Back or Forward: the browser's popstate, which React Router
 * handles without calling its navigate (so with no instrumentation).
 */
const guarded = (imports: Readonly<Record<string, () => Promise<boolean>>>, allowed = true) => {
  const loads: Array<string> = [];
  const started: Array<string> = [];
  const popListeners: Array<() => void> = [];
  const guard = navigationGuard({
    missingModules: (pathname) => [`/assets${pathname}.js`],
    loads: (url) => imports[url]?.() ?? Promise.resolve(true),
    reloadOnce: (href) => {
      loads.push(href);
      return allowed;
    },
    href: () => "https://gratos.dev/docs/relay",
    onPop: (listener) => {
      popListeners.push(listener);
    },
  });
  const navigate = (to: string) =>
    void guard.navigate(
      () => {
        started.push(to);
        return Promise.resolve(ran);
      },
      { to, currentUrl: "/docs/relay" },
    );
  const pop = () => {
    for (const listener of popListeners) {
      listener();
    }
  };
  return { guard, loads, started, navigate, pop };
};

describe("the navigation guard", () => {
  it("loads the target as a document when a chunk it needs fails, and never starts it", async () => {
    const { guard, loads, started, navigate } = guarded({
      "/assets/changelog.js": () => Promise.resolve(false),
    });
    navigate("/changelog");
    await settle();
    expect(loads).toEqual(["https://gratos.dev/changelog"]);
    expect(started).toEqual([]);
    expect(guard.refused.get()).toBeUndefined();
  });

  it("acts on a failed import only while its navigation is the current one", async () => {
    for (const allowed of [true, false]) {
      const slow = Promise.withResolvers<boolean>();
      const { guard, loads, started, navigate } = guarded(
        { "/assets/changelog.js": () => slow.promise },
        allowed,
      );
      // An older click whose chunk is slow to fail, then a newer one whose chunks load.
      navigate("/changelog");
      navigate("/license");
      await settle();
      expect(started).toEqual(["/license"]);
      slow.resolve(false);
      await settle();
      // No document load of the older target, no notice for it, and it never starts.
      expect(loads).toEqual([]);
      expect(guard.refused.get()).toBeUndefined();
      expect(started).toEqual(["/license"]);
    }
  });

  it("never acts on a failed import once a Back or Forward (a POP) has happened", async () => {
    for (const allowed of [true, false]) {
      const slow = Promise.withResolvers<boolean>();
      const { guard, loads, started, navigate, pop } = guarded(
        { "/assets/changelog.js": () => slow.promise },
        allowed,
      );
      // A click whose chunk is slow to fail, then the reader goes Back, and the POP completes.
      navigate("/changelog");
      await settle();
      pop();
      await settle();
      expect(guard.pending()).toBeUndefined();
      slow.resolve(false);
      await settle();
      // No document load of the target the reader left, no notice for it, and it never starts.
      expect(loads).toEqual([]);
      expect(guard.refused.get()).toBeUndefined();
      expect(started).toEqual([]);
    }
  });

  it("clears a refused navigation's notice on a Back or Forward", async () => {
    const { guard, navigate, pop } = guarded(
      { "/assets/changelog.js": () => Promise.resolve(false) },
      false,
    );
    navigate("/changelog");
    await settle();
    expect(guard.refused.get()).toBe("https://gratos.dev/changelog");
    pop();
    expect(guard.refused.get()).toBeUndefined();
  });

  it("keeps the newer navigation's target while an older one settles", async () => {
    const slow = Promise.withResolvers<boolean>();
    const held = Promise.withResolvers<typeof ran>();
    const loads: Array<string> = [];
    const guard = navigationGuard({
      missingModules: (pathname) => [`/assets${pathname}.js`],
      loads: (url) => (url === "/assets/changelog.js" ? slow.promise : Promise.resolve(true)),
      reloadOnce: (href) => {
        loads.push(href);
        return true;
      },
      href: () => "https://gratos.dev/docs/relay",
      onPop: () => {},
    });
    void guard.navigate(() => Promise.resolve(ran), {
      to: "/changelog",
      currentUrl: "/docs/relay",
    });
    // The newer navigation runs (its loader's query is in flight).
    void guard.navigate(() => held.promise, { to: "/license", currentUrl: "/docs/relay" });
    await settle();
    slow.resolve(true);
    await settle();
    // A stale documentId now reloads to the newer target, not to the page.
    expect(guard.pending()).toBe("https://gratos.dev/license");
    held.resolve(ran);
    await settle();
    expect(guard.pending()).toBeUndefined();
    expect(loads).toEqual([]);
  });
});
