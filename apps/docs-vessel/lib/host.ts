// What Vessel tells the site's pages, in place of apps/docs/app/host.ts (tsconfig.json's `paths`):
// see there for each export.
import { loadRoute, matchRoute, routeModule } from "./routes.ts";

export { VERSION } from "./generated/version.ts";

/** This page's build: the id Vessel writes into every document. */
export const buildVersion = (): string => {
  const state =
    typeof document === "undefined" ? undefined : document.getElementById("__bless")?.textContent;
  const parsed: unknown = JSON.parse(state ?? "null");
  return typeof parsed === "object" &&
    parsed !== null &&
    "build" in parsed &&
    typeof parsed.build === "string"
    ? parsed.build
    : "unknown";
};

/** The route `pathname` is at, by its id, when its code has not loaded yet. */
export const missingModules = (pathname: string): ReadonlyArray<string> => {
  const route = matchRoute(pathname);
  return route === undefined || routeModule(route.id) !== undefined ? [] : [route.id];
};

/** Loads a route's code: true when it loads. */
export const loadModule = async (id: string): Promise<boolean> => {
  try {
    await loadRoute(id);
    return true;
  } catch {
    return false;
  }
};

const popListeners = new Set<() => void>();

export const onPop = (listener: () => void): void => {
  popListeners.add(listener);
};

/** Tells onPop's listeners: lib/navigate.ts holds the browser's own event back. */
export const popped = (): void => {
  for (const listener of popListeners) {
    listener();
  }
};
