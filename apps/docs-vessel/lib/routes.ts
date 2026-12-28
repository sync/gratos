// The site's routes as the browser needs them: which one an address is, and its code, loaded when a
// navigation first needs it. A page not in this list is Vessel's alone to open (a 404).
import type { ComponentType } from "react";

import type { OperationType } from "relay-runtime";

import type { QueryData } from "../../docs/app/relay/preloaded.ts";
import type { ClientLoaderFunctionArgs } from "./router.tsx";

/** What a route's loaders return: its query's data, or null for a route that loads nothing. */
export type RouteData = QueryData<OperationType> | null;

/** What a navigation needs of a route's module (lib/routes/). */
export interface RouteModule {
  readonly default: ComponentType;
  readonly clientLoader?: (args: ClientLoaderFunctionArgs) => Promise<RouteData>;
}

export interface SiteRoute {
  readonly id: string;
  /** Whether it loads nothing for an address: a move to another of its addresses stays on the page. */
  readonly loadsNothing: boolean;
  readonly params: Readonly<Record<string, string>>;
}

const ROUTES: ReadonlyArray<{
  readonly id: string;
  readonly path: RegExp;
  readonly loadsNothing?: true;
  readonly load: () => Promise<RouteModule>;
}> = [
  { id: "home", path: /^\/$/, load: () => import("./routes/home.ts") },
  {
    id: "page",
    path: /^\/docs\/(?<slug>[^/]+)\/?$/,
    load: () => import("./routes/page.ts"),
  },
  { id: "changelog", path: /^\/changelog\/?$/, load: () => import("./routes/changelog.ts") },
  {
    id: "compile",
    path: /^\/compile\/?$/,
    loadsNothing: true,
    load: () => import("./routes/compile.ts"),
  },
  {
    id: "license",
    path: /^\/license\/?$/,
    loadsNothing: true,
    load: () => import("./routes/license.ts"),
  },
  {
    id: "playground",
    path: /^\/playground\/?$/,
    loadsNothing: true,
    load: () => import("./routes/playground.ts"),
  },
  { id: "search", path: /^\/search\/?$/, load: () => import("./routes/search.ts") },
];

const modules = new Map<string, RouteModule>();

/** A path as Vessel's router reads it, decoded, or undefined for one it refuses. */
const decoded = (pathname: string): string | undefined => {
  try {
    return /%2f/i.test(pathname) ? undefined : decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
};

/** The route at `pathname`, if this app has it. */
export const matchRoute = (pathname: string): SiteRoute | undefined => {
  const at = decoded(pathname) ?? "";
  for (const { id, path, loadsNothing = false } of ROUTES) {
    const match = path.exec(at);
    if (match !== null) {
      return { id, params: { ...match.groups }, loadsNothing };
    }
  }
  return undefined;
};

/** The module of the route `id`, once loadRoute has loaded it. */
export const routeModule = (id: string): RouteModule | undefined => modules.get(id);

/** The document's page is on screen: its route's code is here, for the next navigation. */
export const shownRoute = (pathname: string, module: RouteModule): void => {
  const route = matchRoute(pathname);
  if (route !== undefined) {
    modules.set(route.id, module);
  }
};

/** Loads the code of the route `id`. */
export const loadRoute = async (id: string): Promise<RouteModule> => {
  const known = modules.get(id);
  if (known !== undefined) {
    return known;
  }
  const route = ROUTES.find((candidate) => candidate.id === id);
  if (route === undefined) {
    throw new Error(`There is no route ${id}.`);
  }
  const module = await route.load();
  modules.set(id, module);
  return module;
};
