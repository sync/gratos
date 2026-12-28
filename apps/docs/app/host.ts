// What the site's host tells its pages (package.json's `#host`): the version it was built with, its
// build's id, and which route code a navigation still needs. This is React Router's; the Vessel app
// has its own (apps/docs-vessel/lib/host.ts), which its tsconfig puts in this one's place.
import { matchRoutes } from "react-router";
import type { RouteObject } from "react-router";

declare global {
  interface Window {
    /** React Router's browser manifest (its own global; read defensively here). */
    readonly __reactRouterManifest?: unknown;
    /** The route modules React Router has loaded, by route id (its own global). */
    readonly __reactRouterRouteModules?: unknown;
  }
}

/**
 * Gratos' version: packages/gratos/package.json's, read when the app is built (vite.config.ts
 * defines it). The two packages share one version.
 */
const version: unknown = import.meta.env["GRATOS_VERSION"];
export const VERSION = typeof version === "string" ? version : "";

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

/** Imports `url` (a route chunk): true when it loads. */
export const loadModule = async (url: string): Promise<boolean> => {
  try {
    await import(/* @vite-ignore */ url);
    return true;
  } catch {
    return false;
  }
};

/**
 * Calls `listener` on each native Back or Forward (the browser's popstate): React Router
 * navigates for it without calling navigate, so the instrumentation never sees it.
 */
export const onPop = (listener: () => void): void => {
  if (typeof window !== "undefined") {
    window.addEventListener("popstate", listener);
  }
};
