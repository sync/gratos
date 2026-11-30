// Old tabs after a deploy (docs/plan.html D8). A page built before a deploy can send a documentId
// the new server no longer trusts (PERSISTED_DOCUMENT_NOT_FOUND), or ask for a route chunk the new
// build no longer has. Either way the page loads again, once, from the new build: at the address
// its navigation was going to (the target, not the page it leaves), or where it is.
//
// The guard: sessionStorage remembers the build that reloaded (React Router's manifest version).
// A page of that same build never reloads again (the reload brought the old build back: another
// instance still serving it during a deploy's overlap); a page of a later build may, for a later
// deploy. Every access is in a try/catch, and with storage blocked nothing reloads at all, so it
// can never loop.
import { matchRoutes } from "react-router";
import type { ClientInstrumentation, RouteObject } from "react-router";

declare global {
  interface Window {
    /** React Router's browser manifest (its own global; read defensively here). */
    readonly __reactRouterManifest?: unknown;
    /** The route modules React Router has loaded, by route id (its own global). */
    readonly __reactRouterRouteModules?: unknown;
  }
}

/** The sessionStorage key: the build version that last reloaded. */
export const RELOAD_KEY = "gratos-docs-reloaded-build";

/** The code trustedDocuments() answers a retired documentId with. */
export const STALE_DOCUMENT = "PERSISTED_DOCUMENT_NOT_FOUND";

export interface ReloadDeps {
  /** The session's storage (throws when blocked). */
  readonly storage: () => Pick<Storage, "getItem" | "setItem">;
  /** The build version of this page. */
  readonly version: () => string;
  /** Loads `href` as a new document. */
  readonly load: (href: string) => void;
}

/**
 * Loads `href` (default: the pending navigation's target, else this page) again, once per build:
 * true when it does (the page is about to unload), false when the guard forbids it.
 */
export const reloadOnceWith =
  (deps: ReloadDeps) =>
  (href: string): boolean => {
    try {
      const storage = deps.storage();
      const version = deps.version();
      if (storage.getItem(RELOAD_KEY) === version) {
        return false;
      }
      storage.setItem(RELOAD_KEY, version);
    } catch {
      return false;
    }
    deps.load(href);
    return true;
  };

/** Whether a GraphQL payload says its documentId is retired. */
export const isStaleDocument = (payload: unknown): boolean => {
  if (typeof payload !== "object" || payload === null || !("errors" in payload)) {
    return false;
  }
  const { errors } = payload;
  return (
    Array.isArray(errors) &&
    errors.some(
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "extensions" in error &&
        typeof error.extensions === "object" &&
        error.extensions !== null &&
        "code" in error.extensions &&
        error.extensions.code === STALE_DOCUMENT,
    )
  );
};

/** One route of React Router's browser manifest (window.__reactRouterManifest.routes). */
interface ManifestRoute {
  readonly id: string;
  readonly parentId: string | undefined;
  readonly path: string | undefined;
  readonly index: boolean;
  readonly modules: ReadonlyArray<string>;
}

const stringOr = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** The browser manifest's routes, read defensively (an internal global of React Router's). */
const manifestRoutes = (): ReadonlyArray<ManifestRoute> => {
  const manifest = typeof window === "undefined" ? undefined : window.__reactRouterManifest;
  const routes =
    typeof manifest === "object" && manifest !== null && "routes" in manifest
      ? manifest.routes
      : undefined;
  if (typeof routes !== "object" || routes === null) {
    return [];
  }
  return Object.values(routes).flatMap((route: unknown) => {
    if (typeof route !== "object" || route === null) {
      return [];
    }
    const id = "id" in route ? stringOr(route.id) : undefined;
    if (id === undefined) {
      return [];
    }
    const module = "module" in route ? stringOr(route.module) : undefined;
    const clientLoader =
      "clientLoaderModule" in route ? stringOr(route.clientLoaderModule) : undefined;
    return [
      {
        id,
        parentId: "parentId" in route ? stringOr(route.parentId) : undefined,
        path: "path" in route ? stringOr(route.path) : undefined,
        index: "index" in route && route.index === true,
        modules: [module, clientLoader].flatMap((url) => (url === undefined ? [] : [url])),
      },
    ];
  });
};

/** This page's build version: React Router's manifest version. */
export const buildVersion = (): string => {
  const manifest = typeof window === "undefined" ? undefined : window.__reactRouterManifest;
  return (
    (typeof manifest === "object" && manifest !== null && "version" in manifest
      ? stringOr(manifest.version)
      : undefined) ?? "unknown"
  );
};

/** The routes of the manifest as a tree matchRoutes reads, each with its manifest entry. */
const routeTree = (routes: ReadonlyArray<ManifestRoute>) => {
  const byParent = new Map<string | undefined, Array<ManifestRoute>>();
  for (const route of routes) {
    byParent.set(route.parentId, [...(byParent.get(route.parentId) ?? []), route]);
  }
  const build = (parentId: string | undefined): Array<RouteObject> =>
    (byParent.get(parentId) ?? []).map((route): RouteObject => {
      const path = route.path === undefined ? {} : { path: route.path };
      return route.index
        ? { id: route.id, index: true, ...path }
        : { id: route.id, ...path, children: build(route.id) };
    });
  return build(undefined);
};

/**
 * The module URLs a navigation to `pathname` needs and this page has not loaded, from the
 * routes React Router knows (a route it has not discovered yet is its own: it checks the build
 * version when it asks the server for it, and reloads itself).
 */
export const missingModules = (pathname: string): ReadonlyArray<string> => {
  const routes = manifestRoutes();
  const matches = matchRoutes(routeTree(routes), pathname) ?? [];
  const loaded = typeof window === "undefined" ? undefined : window.__reactRouterRouteModules;
  const ids = new Set(matches.map((match) => match.route.id));
  return routes
    .filter(
      (route) =>
        ids.has(route.id) && !(typeof loaded === "object" && loaded !== null && route.id in loaded),
    )
    .flatMap((route) => route.modules);
};

/** The browser's guard: sessionStorage, this build's version, a document load. */
export const reloadOnce = reloadOnceWith({
  storage: () => window.sessionStorage,
  version: buildVersion,
  load: (href) => {
    window.location.assign(href);
  },
});

/** The address the router is navigating to, while a navigation runs. */
let pending: string | undefined;

/** Reloads, once, at the pending navigation's target or this page: see reloadOnce. */
export const reloadForStaleBuild = (): boolean => reloadOnce(pending ?? window.location.href);

/** Imports `url` (a route chunk), true when it loads. */
const loads = async (url: string): Promise<boolean> => {
  try {
    await import(/* @vite-ignore */ url);
    return true;
  } catch {
    return false;
  }
};

/**
 * Router instrumentation for the client: each navigation records its target (where a stale
 * documentId reloads to), and first loads the route chunks it needs that this page lacks. A chunk
 * that fails to load (a deploy renamed it) loads the target as a new document, once per build,
 * and the navigation never starts: React Router would otherwise reload the page it leaves, with
 * no guard. When the guard forbids it, the navigation goes on, and React Router does what it does.
 */
export const reloadInstrumentation: ClientInstrumentation = {
  router: (router) => {
    router.instrument({
      navigate: async (navigate, info) => {
        if (typeof info.to !== "string") {
          await navigate();
          return;
        }
        const target = new URL(info.to, window.location.href);
        pending = target.href;
        try {
          const results = await Promise.all(missingModules(target.pathname).map(loads));
          if (results.includes(false) && reloadOnce(target.href)) {
            // The page is unloading: the navigation never starts.
            await new Promise<never>(() => {});
          }
          await navigate();
        } finally {
          pending = undefined;
        }
      },
    });
  },
};
