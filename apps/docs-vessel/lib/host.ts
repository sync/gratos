// What Vessel tells the site's pages, in place of apps/docs/app/host.ts (tsconfig.json's `paths`):
// see there for each export.
import { loadRoute, matchRoute, routeModule } from "./routes.ts";

/** The text at `path` in what Vessel writes into every document, if there is one. */
const documentText = (...path: ReadonlyArray<string>): string | undefined => {
  const state =
    typeof document === "undefined" ? undefined : document.getElementById("__bless")?.textContent;
  const value = path.reduce<unknown>(
    (parent, key) =>
      typeof parent === "object" && parent !== null
        ? Object.entries(parent).find(([name]) => name === key)?.[1]
        : undefined,
    JSON.parse(state ?? "null"),
  );
  return typeof value === "string" ? value : undefined;
};

/** This page's build. */
export const buildVersion = (): string => documentText("build") ?? "unknown";

/**
 * The address the server answered with this document: its page's data says it, and for an error's
 * document, which has none, the browser (not in every one's words).
 */
export const documentAddress = (): string | undefined => {
  const pathname = documentText("data", "place", "pathname");
  if (pathname !== undefined) {
    return `${pathname}${documentText("data", "place", "search") ?? ""}`;
  }
  const requested = performance.getEntriesByType("navigation")[0]?.name;
  return requested !== undefined && URL.canParse(requested) ? requested : undefined;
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

/** Whether the document is on its way out: it stays on screen until the next one arrives. */
let leaving = false;
export const isLeaving = (): boolean => leaving;

/** Loads the address's own document. */
export const leave = (): void => {
  leaving = true;
  window.location.reload();
};

/** Loads `href` as a new document. A link clicked before it arrives wins (lib/navigate.ts). */
export const loadDocument = (href: string): void => {
  leaving = true;
  window.location.assign(href);
};
