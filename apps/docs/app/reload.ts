// Old tabs after a deploy (docs/plan.html D8). A page built before a deploy can send a documentId
// the new server no longer trusts (PERSISTED_DOCUMENT_NOT_FOUND), or ask for a route chunk the new
// build no longer has. Either way the page loads again, once, from the new build: at the address
// its navigation was going to (the target, not the page it leaves), or where it is.
//
// The guard: sessionStorage remembers every build that reloaded this session (React Router's
// manifest versions, the last RELOADED_BUILDS_KEPT). A page of one of those builds never reloads
// again (the reload brought an old build back: another instance still serving it during a deploy's
// overlap, after A, B and A again, or a page and /graphql answering from different builds); a page
// of another build may, for a later deploy. Every access is in a try/catch, and with storage
// blocked nothing reloads at all, so it can never loop.
//
// The load asks for a fresh document: the address carries `_reload=<token>`, which the server
// ignores and the client removes before it hydrates (withoutReloadParam). Pages already send
// `Cache-Control: no-cache`, and the token remains defense-in-depth, against any intermediary cache
// and against pages a browser stored under the earlier 60 s rule, so the one reload the guard
// allows is never spent on the old build.
//
// When the guard refuses a navigation whose route chunks are gone, the navigation never starts
// (React Router would import the chunk and reload the page it leaves, unguarded): the page shows
// a notice with a link that loads the target (refusedNavigation, app/components/staleBuild.tsx).
//
// Every navigation counts, and only the latest acts on its imports: a click goes through React
// Router's navigate (the instrumentation below), and a native Back or Forward, which React Router
// handles from the browser's popstate without calling navigate, through a popstate listener.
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

/** The sessionStorage key: the build versions that reloaded this session, as a JSON array. */
export const RELOAD_KEY = "gratos-docs-reloaded-build";

/** How many reloaded builds the guard remembers, the latest ones. */
export const RELOADED_BUILDS_KEPT = 8;

/**
 * The builds stored under RELOAD_KEY: a JSON array's strings, or, for anything else, the value
 * itself (an older page stored one bare version).
 */
const reloadedBuilds = (stored: string | null): ReadonlyArray<string> => {
  if (stored === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed)) {
      return parsed.filter((entry): entry is string => typeof entry === "string");
    }
  } catch {
    // Not JSON: an older page's bare version.
  }
  return [stored];
};

/** The query parameter that makes a reload's document request miss the HTTP cache. */
export const RELOAD_PARAM = "_reload";

/** `href` with a fresh RELOAD_PARAM: a document request no cache can answer. */
export const freshHref = (href: string, token = Date.now().toString(36)): string => {
  const url = new URL(href);
  url.searchParams.set(RELOAD_PARAM, token);
  return url.href;
};

/**
 * The address `href` stands for without RELOAD_PARAM (path, query and hash), or undefined when it
 * has none: what the client puts back in the address bar before it hydrates.
 */
export const withoutReloadParam = (href: string): string | undefined => {
  const url = new URL(href);
  if (!url.searchParams.has(RELOAD_PARAM)) {
    return undefined;
  }
  url.searchParams.delete(RELOAD_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
};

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
 * Loads `href` (default: the pending navigation's target, else this page) again, once per build
 * and session: true when it does (the page is about to unload), false when the guard forbids it.
 */
export const reloadOnceWith =
  (deps: ReloadDeps) =>
  (href: string): boolean => {
    try {
      const storage = deps.storage();
      const version = deps.version();
      const reloaded = reloadedBuilds(storage.getItem(RELOAD_KEY));
      if (reloaded.includes(version)) {
        return false;
      }
      storage.setItem(
        RELOAD_KEY,
        JSON.stringify([...reloaded, version].slice(-RELOADED_BUILDS_KEPT)),
      );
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
 * The module URLs a navigation to `pathname` needs and this page has not loaded, from React
 * Router's browser manifest, which holds every route from the first load (routeDiscovery
 * "initial", react-router.config.ts: a route discovered lazily would be React Router's to reload
 * for, without this guard).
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

/** The browser's guard: sessionStorage, this build's version, a fresh document load. */
export const reloadOnce = reloadOnceWith({
  storage: () => window.sessionStorage,
  version: buildVersion,
  load: (href) => {
    window.location.assign(freshHref(href));
  },
});

/** Imports `url` (a route chunk), true when it loads. */
const loads = async (url: string): Promise<boolean> => {
  try {
    await import(/* @vite-ignore */ url);
    return true;
  } catch {
    return false;
  }
};

/** A promise that never settles: a navigation that never starts. */
const never = () => new Promise<never>(() => {});

/** React Router's navigate instrumentation: it runs the navigation by calling `navigate`. */
type NavigateInstrument = NonNullable<
  Parameters<
    Parameters<NonNullable<ClientInstrumentation["router"]>>[0]["instrument"]
  >[0]["navigate"]
>;

export interface NavigationGuardDeps {
  /** The module URLs a navigation to `pathname` needs and the page lacks (missingModules). */
  readonly missingModules: (pathname: string) => ReadonlyArray<string>;
  /** Imports a route chunk: true when it loads. */
  readonly loads: (url: string) => Promise<boolean>;
  /** Loads `href` as a new document once per build (reloadOnce): false when the guard forbids. */
  readonly reloadOnce: (href: string) => boolean;
  /** The address of the page, which a navigation's `to` is resolved against. */
  readonly href: () => string;
  /**
   * Calls `listener` on each native Back or Forward (the browser's popstate): React Router
   * navigates for it without calling navigate, so the instrumentation never sees it.
   */
  readonly onPop: (listener: () => void) => void;
}

/**
 * The navigation side of the guard: each navigation records its target (where a stale documentId
 * reloads to), and first loads the route chunks it needs that this page lacks. A chunk that fails
 * to load (a deploy renamed it) loads the target as a new document, once per build, and the
 * navigation never starts: React Router would otherwise import the chunk again and reload the page
 * it leaves, with no guard. When the guard forbids the load, the navigation never starts either,
 * and `refused` holds its target until the next navigation starts (the page shows a notice with a
 * link to it). Only the latest navigation acts on its imports: one that a newer navigation, a
 * click or a Back or Forward (onPop), superseded while its imports ran never starts, loads nothing
 * and shows nothing. React Router runs a navigation whose instrumentation returns without running
 * it, so a navigation that must not start is held instead, for good.
 */
export const navigationGuard = (deps: NavigationGuardDeps) => {
  /** The address the router is navigating to, while a navigation runs. */
  let pending: string | undefined;
  /**
   * The number of the latest navigation. A navigation acts (loads a document, shows the notice,
   * starts, clears `pending`) only while it is the latest: an older click whose import settles
   * late would otherwise load or name a target the reader has left.
   */
  let latest = 0;
  let refused: string | undefined;
  const listeners = new Set<() => void>();

  const setRefused = (href: string | undefined): void => {
    if (refused === href) {
      return;
    }
    refused = href;
    for (const listener of listeners) {
      listener();
    }
  };

  // A Back or Forward is a navigation of its own, to an entry of this document (whose route
  // chunks it loaded already): it supersedes any navigation running, has no target to reload to
  // (the page's address is the entry's), and ends a refused navigation's notice.
  deps.onPop(() => {
    latest += 1;
    pending = undefined;
    setRefused(undefined);
  });

  const navigate: NavigateInstrument = async (run, info) => {
    latest += 1;
    const id = latest;
    const target = typeof info.to === "string" ? new URL(info.to, deps.href()) : undefined;
    pending = target?.href;
    setRefused(undefined);
    try {
      if (target !== undefined) {
        const results = await Promise.all(deps.missingModules(target.pathname).map(deps.loads));
        if (id !== latest) {
          // A newer navigation (a click, or a Back or Forward) started meanwhile: this one is
          // superseded, and never starts (as React Router would cancel it for the newer one).
          await never();
        }
        if (results.includes(false)) {
          if (!deps.reloadOnce(target.href)) {
            // The guard refused: a known failed import never reaches React Router's loader.
            pending = undefined;
            setRefused(target.href);
          }
          // The page is unloading, or shows the notice: the navigation never starts.
          await never();
        }
      }
      await run();
    } finally {
      if (id === latest) {
        pending = undefined;
      }
    }
  };

  return {
    navigate,
    /** The pending navigation's target, if one runs. */
    pending: (): string | undefined => pending,
    /** The refused navigation's target, for useSyncExternalStore. */
    refused: {
      subscribe: (listener: () => void): (() => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      get: (): string | undefined => refused,
    },
  };
};

/** The browser's navigation guard. */
const guard = navigationGuard({
  missingModules,
  loads,
  reloadOnce,
  href: () => window.location.href,
  onPop: (listener) => {
    if (typeof window !== "undefined") {
      window.addEventListener("popstate", listener);
    }
  },
});

/**
 * The target of the last navigation the guard refused to load as a document (its chunks are gone,
 * and this build has reloaded already), until the next navigation starts: the page shows a notice
 * with a link to it (app/components/staleBuild.tsx).
 */
export const refusedNavigation = guard.refused;

/** Reloads, once, at the pending navigation's target or this page: see reloadOnce. */
export const reloadForStaleBuild = (): boolean =>
  reloadOnce(guard.pending() ?? window.location.href);

/** Router instrumentation for the client: see navigationGuard. */
export const reloadInstrumentation: ClientInstrumentation = {
  router: (router) => {
    router.instrument({ navigate: guard.navigate });
  },
};
