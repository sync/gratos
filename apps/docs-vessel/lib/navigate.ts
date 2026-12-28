// Client navigation (docs/plan.html, "The docs site on Vessel", decision 4). Vessel has no client
// loader: it asks the server for the next page's data, waits for all of it, then shows the page.
// Here each navigation runs the route's own clientLoader beside Vessel's request, which the server
// answers with the page's place alone (lib/server.server.ts), and Vessel gets that answer once the
// loader has resolved: its query's first payload is in Relay's store (heldFetch). So the old page
// stays on screen, with the progress bar, until the new one can render, and deferred parts arrive
// after it.
//
// - A click on a Link is held here, before Vessel's own listener sees it, then made again. A
//   navigation from code (useNavigate) makes that click too: Vessel exports no way to navigate.
// - Back and Forward are held the same way, on the browser's popstate. The address has changed by
//   then; the page has not.
// - The last action wins: each one aborts a query still loading, and a navigation Vessel has
//   started, whose late answer it then ignores (cancelVessel).
// - Only the fragment changes: the browser scrolls, and nothing loads.
// - The next address is the same route's, which loads nothing (the playgrounds' examples): the page
//   stays, and hears of its new spot (lib/where.ts). Vessel would mount it again, and end the
//   compile playground's worker.
//
// These things here are Vessel's internals: the attribute its Link carries, how it asks for a page
// (heldFetch), how it reads a popstate
// event (cancelVessel, reopen), the id it keeps in history.state, the positions it keeps for a
// reload (savedScrolls), and the aria-busy it sets while it waits for a page.
import { guardedNavigate, withoutReloadParam } from "../../docs/app/reload.ts";
import { documentAddress, popped } from "./host.ts";
import { loadRoute, matchRoute } from "./routes.ts";
import type { RouteData, RouteModule } from "./routes.ts";
import { keepKey, makeWhere, newKey, spotNow, stateNow } from "./where.ts";
import type { Where } from "./where.ts";

/** A page's load: its route's code and its clientLoader's result, or why it failed. */
export type Settled =
  | { readonly module: RouteModule; readonly loaded: RouteData }
  | { readonly status: number };

/** A load, whose result is also there to read once it settled. */
export interface Load {
  /** Where the page will be on its route, once it shows. */
  readonly where: Where;
  readonly promise: Promise<Settled>;
  settled: Settled | undefined;
}

const attribute = "data-bless-link";

/** The loads whose page has not mounted yet, by address (React may render a page many times). */
const loads = new Map<string, Load>();

const keyOf = ({ pathname, search }: { readonly pathname: string; readonly search: string }) =>
  `${pathname}${search}`;

/** Aborts what the last action started, until its page is on screen. */
let controller: AbortController | undefined;
/** Whether Vessel has been let navigate, and has shown no page since. */
let handed = false;
/** Whether Vessel waits for a page: from its start until it hands the page to React. */
const busy = (): boolean => document.getElementById("bless")?.hasAttribute("aria-busy") === true;
/** The page on screen, which the address stops naming during a Back or Forward. */
let shown = "";
/** Whether that page is an error's: opening its address again is then a new try. */
let failed = false;
/** The page Vessel was last let open: the address may have changed again since. */
let opening = "";
/** That page, when a new action started while React had it and had not shown it yet. */
let drawing: string | undefined;
/** The page React has and has not shown yet, whether or not a new action started since. */
const next = (): string | undefined => drawing ?? (handed && !busy() ? opening : undefined);
/** The path Vessel is at: it tells pages apart by that alone, as written. */
let vesselPath = "";
/** Whether the page Vessel is opening is a Back's or Forward's. */
let returning = false;

// The navigation's state, for React (useNavigation).

let pending = false;
const listeners = new Set<() => void>();
const IDLE = { state: "idle" } as const;
const LOADING = { state: "loading" } as const;

export const navigation = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => (pending ? LOADING : IDLE),
  server: () => IDLE,
};

const setPending = (value: boolean): void => {
  if (pending !== value) {
    pending = value;
    for (const listener of listeners) {
      listener();
    }
  }
};

/** The status a loader threw (a Response: lib/router.tsx's `data`), or 500 for a failure. */
const statusOf = (error: unknown): number =>
  typeof error === "object" &&
  error !== null &&
  "status" in error &&
  typeof error.status === "number"
    ? error.status
    : 500;

/** Runs the route's clientLoader for `target`, whose code guardedNavigate loaded already. */
const load = (target: URL, signal: AbortSignal, key: string): Load => {
  const run = async (): Promise<Settled> => {
    const route = matchRoute(target.pathname);
    if (route === undefined) {
      return { status: 404 };
    }
    try {
      const module = await loadRoute(route.id);
      const loaded =
        (await module.clientLoader?.({
          request: new Request(target, { signal }),
          params: route.params,
        })) ?? null;
      return { module, loaded };
    } catch (error) {
      return { status: statusOf(error) };
    }
  };
  const entry: Load = {
    where: makeWhere({ key, search: target.search, hash: target.hash }),
    promise: run(),
    settled: undefined,
  };
  void entry.promise.then((settled) => {
    entry.settled = settled;
  });
  return entry;
};

/**
 * The load of the page at `place`, which renders it. Vessel can show a page no action here started
 * (a save in dev): its load starts now.
 */
export const loadFor = (place: { readonly pathname: string; readonly search: string }): Load => {
  const key = keyOf(place);
  const known = loads.get(key);
  if (known !== undefined) {
    return known;
  }
  // With the fragment, which may hold the reader's code.
  const target = new URL(key, window.location.href);
  target.hash = keyOf(window.location) === key ? window.location.hash : "";
  const started = load(target, new AbortController().signal, spotNow().key);
  loads.set(key, started);
  return started;
};

/** The page has taken `entry`: the next navigation to its address loads again. */
export const taken = (
  place: { readonly pathname: string; readonly search: string },
  entry: Load,
) => {
  if (loads.get(keyOf(place)) === entry) {
    loads.delete(keyOf(place));
  }
};

/** Where the document's page is, from before it hydrates. */
let first: Where | undefined;
/** Whether the document's page has hydrated: Vessel hears no popstate until then. */
let started = false;
/** Whether the document is on its way out: it is not the address's, and stays on screen meanwhile. */
let leaving = false;

/** Loads the address's own document. */
const leave = (): void => {
  leaving = true;
  window.location.reload();
};

/** Loads the document of `target`, which the reader chose while this one was on its way out. */
const leaveFor = (target: URL): void => {
  if (keyOf(target) !== keyOf(window.location)) {
    window.location.assign(target);
    return;
  }
  // The address's own, which assign() would not load for a new fragment.
  if (target.href !== window.location.href) {
    history.pushState(null, "", target);
  }
  leave();
};

/** The document's page's Where: at the search the server rendered it with. */
export const documentWhere = (search: string): Where => {
  first ??= makeWhere(spotNow());
  first.set({ ...first.get(), search });
  return first;
};

/** The page on screen: its route, and where it is on it. None for an error's. */
let screen: { readonly route: string | undefined; readonly where: Where } | undefined;

/** A page is on screen, at `where`: called as React commits it, before the layout. */
export const onScreen = (pathname: string, where: Where): (() => void) => {
  const page = { route: matchRoute(pathname)?.id, where };
  screen = page;
  return () => {
    if (screen === page) {
      screen = undefined;
    }
  };
};

/** Whether the page on screen is `target`'s too: its route's, which loads nothing. */
const stays = (target: URL): boolean => {
  const route = matchRoute(target.pathname);
  return route?.loadsNothing === true && next() === undefined && screen?.route === route.id;
};

// The sidebar, which Vessel mounts again with each page: its open groups and its scroll position.

let sidebar: { readonly open: ReadonlySet<string>; readonly top: number } | undefined;

const groupsOf = (aside: Element) => [...aside.querySelectorAll("details")];
const nameOf = (group: Element) => group.querySelector("summary")?.textContent ?? "";

const keepSidebar = (): void => {
  const aside = document.querySelector(".docs-sidebar");
  sidebar =
    aside === null
      ? undefined
      : {
          open: new Set(
            groupsOf(aside)
              .filter((group) => group.open)
              .map(nameOf),
          ),
          top: aside.scrollTop,
        };
};

const restoreSidebar = (): void => {
  const aside = document.querySelector(".docs-sidebar");
  if (aside === null || sidebar === undefined) {
    return;
  }
  for (const group of groupsOf(aside)) {
    group.open ||= sidebar.open.has(nameOf(group));
  }
  aside.scrollTop = sidebar.top;
};

// Vessel's side.

/** Vessel has given React the page it was opening. */
const vesselMoved = (): void => {
  vesselPath = new URL(opening, window.location.href).pathname;
};

/** The events made here, which the listeners below let through. */
const ours = new WeakSet<Event>();

const pop = (state: unknown): void => {
  const event = new PopStateEvent("popstate", { state });
  ours.add(event);
  window.dispatchEvent(event);
};

/**
 * Has Vessel hear that the browser returned to the page on screen, at this entry: it stops what it
 * had started, and gives the entry an id. The address is the page's own for as long as that lasts:
 * a Back has changed it, or the page has moved to another spelling of it (/compile/, /compile).
 */
const popHere = (): void => {
  const { href, pathname } = window.location;
  if (pathname === vesselPath) {
    pop(null);
    return;
  }
  history.replaceState(history.state, "", vesselPath);
  pop(null);
  history.replaceState(history.state, "", href);
};

/** Has Vessel load the address's page again, in the same history entry: an id it does not know. */
const reopen = (): void => {
  pop({ __blessID: "" });
};

/**
 * Stops the navigation Vessel has started (popHere), and leaves the entry as it is. Once React has the page, there is nothing to stop: it shows, until the new action's page does.
 */
const cancelVessel = (): void => {
  if (!handed) {
    return;
  }
  handed = false;
  if (!busy()) {
    return;
  }
  sidebar = undefined;
  const state: unknown = history.state;
  if (keyOf(window.location) === shown && window.location.pathname === vesselPath) {
    // Its own entry, whose id Vessel knows.
    pop(state);
    return;
  }
  popHere();
  history.replaceState(state, "");
};

let clicking = false;

/** Has Vessel open `href`: a click on a link of its own. */
const follow = (href: string): void => {
  const link = document.createElement("a");
  link.href = href;
  link.setAttribute(attribute, "");
  link.hidden = true;
  document.body.append(link);
  clicking = true;
  link.click();
  clicking = false;
  link.remove();
};

/** Ends what the last action started, and returns the signal of a new one. */
const begin = (): AbortSignal => {
  // React has the last page, about to show it: its load is that page's now, which releases it.
  if (handed && !busy()) {
    drawing = opening;
    vesselMoved();
  } else {
    controller?.abort();
  }
  for (const key of loads.keys()) {
    if (key !== drawing) {
      loads.delete(key);
    }
  }
  cancelVessel();
  setPending(false);
  controller = new AbortController();
  return controller.signal;
};

/** Whether the address is the page's on screen, or about to be. */
const atPage = (): boolean =>
  keyOf(window.location) === (drawing ?? shown) || stays(new URL(window.location.href));

/**
 * Loads `target`'s page while Vessel opens it (`open`), unless a newer action took over. Ends once
 * the page has loaded: until then, `target` is where the stale-build guard reloads to.
 */
const hold = async (
  target: URL,
  signal: AbortSignal,
  key: string,
  open: () => void,
): Promise<void> => {
  if (signal.aborted) {
    return;
  }
  setPending(true);
  const entry = load(target, signal, key);
  loads.set(keyOf(target), entry);
  keepSidebar();
  opening = keyOf(target);
  handed = true;
  returning = false;
  open();
  await entry.promise;
};

/** Navigates to `to`, an address of this site. */
export const navigate = (to: string): void => {
  const target = new URL(to, window.location.href);
  if (leaving) {
    leaveFor(target);
    return;
  }
  const signal = begin();
  const same = target.href === window.location.href;
  if (stays(target)) {
    popped();
    moveTo(target, same);
    return;
  }
  // This page, or a place on it: nothing to load, unless it failed.
  const here =
    atPage() && (same || (target.hash !== "" && keyOf(target) === keyOf(window.location)));
  if (here && (!failed || drawing !== undefined)) {
    if (same) {
      // No second history entry. For the stale-build guard, it ends the last navigation as a Back does.
      popped();
      scrollToFragment();
    } else {
      // The browser goes there, and onPopState hears of it.
      follow(target.href);
    }
    return;
  }
  // Behind the stale-build guard (apps/docs/app/reload.ts), which loads the route's code first.
  void guardedNavigate(
    async () => {
      await hold(target, signal, newKey(), () => {
        if (here) {
          if (!same) {
            history.pushState({ __blessID: String(Math.random()) }, "", target.href);
          }
          reopen();
        } else {
          follow(target.href);
        }
      });
      return { status: "success", error: undefined, meta: undefined };
    },
    { to: target.href, currentUrl: window.location.href },
  );
};

/**
 * The browser's fetch, whose answer to Vessel's request for a page waits until that page can
 * render. An error waits too: the page's own shows, or the stale-build guard loads the document.
 */
const heldFetch =
  (own: typeof fetch): typeof fetch =>
  async (input, init) => {
    const loading = handed ? loads.get(opening)?.promise : undefined;
    if (
      loading === undefined ||
      new Headers(init?.headers).get("accept") !== "application/vnd.vessel+json"
    ) {
      return own(input, init);
    }
    const answer = own(input, init);
    await Promise.allSettled([loading, answer]);
    return answer;
  };

const isAnchor = (target: EventTarget): target is HTMLAnchorElement =>
  "tagName" in target && target.tagName === "A";

const onClick = (event: MouseEvent): void => {
  if (
    clicking ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  const link = event.composedPath().find(isAnchor);
  if (link?.getAttribute("href")?.startsWith("#") === true && !atPage()) {
    // A Back or Forward has changed the address already: the link means the page on screen.
    event.preventDefault();
    const target = new URL(`${drawing ?? shown}${link.hash}`, window.location.href);
    if (next() === undefined && !failed) {
      begin();
      popped();
      moveTo(target, false);
    } else {
      navigate(target.href);
    }
    return;
  }
  if (
    link === undefined ||
    !link.hasAttribute(attribute) ||
    link.hasAttribute("download") ||
    (link.target !== "" && link.target !== "_self") ||
    link.origin !== window.location.origin ||
    (link.hash !== "" && keyOf(link) === keyOf(window.location))
  ) {
    return;
  }
  event.preventDefault();
  navigate(link.href);
};

const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

/** The positions Vessel kept from before a reload, by its id of the entry: `[[id, [x, y]], …]`. */
const savedScrolls = (): ReadonlyArray<readonly [string, number]> => {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem("vessel:scroll") ?? "[]");
    return listOf(saved).flatMap((entry) => {
      const [id, at] = listOf(entry);
      const top = listOf(at)[1];
      return typeof top === "number" ? [[String(id), top] as const] : [];
    });
  } catch {
    // No storage, or not Vessel's.
    return [];
  }
};

/** Where each history entry was scrolled to, by Vessel's id of the entry. */
const scrolls = new Map<string, number>();
let entryId = "";

const idOf = (state: unknown): string =>
  typeof state === "object" && state !== null && "__blessID" in state
    ? String(state.__blessID)
    : "";

/** What the address's fragment names on this page. */
const fragmentTarget = (): Element | null => {
  try {
    return document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
  } catch {
    // Not percent-encoded as it should be: it names nothing.
    return null;
  }
};

/** Scrolls to what the address's fragment names, or to the top. */
const scrollToFragment = (): void => {
  const target = fragmentTarget();
  if (target === null) {
    window.scrollTo({ top: 0, behavior: "instant" });
  } else {
    target.scrollIntoView({ behavior: "instant" });
  }
};

/**
 * The page on screen, or the one React is about to show in its place, is at another entry now: its
 * route is told so.
 */
const moved = (): void => {
  popHere();
  entryId = idOf(history.state);
  shown = keyOf(window.location);
  const where = drawing === undefined ? (screen?.where ?? first) : loads.get(drawing)?.where;
  where?.set(spotNow());
};

/** Puts the page on screen at `target`, in a new history entry or (`replace`) in this one's place. */
const moveTo = (target: URL, replace: boolean): void => {
  const state = { key: newKey() };
  if (replace) {
    history.replaceState(state, "", target);
  } else {
    history.pushState(state, "", target);
  }
  moved();
  scrollToFragment();
};

/**
 * The address changed, and the page did not: nothing loads. The browser scrolls for a link's click
 * (whose entry has no state yet), but not for a Back or Forward, since Vessel restores positions.
 */
const moveWithinPage = (): void => {
  const id = idOf(history.state);
  moved();
  if (id === "") {
    return;
  }
  const top = scrolls.get(id);
  if (top === undefined) {
    scrollToFragment();
  } else {
    window.scrollTo({ top, behavior: "instant" });
    // The entry has a new id, and a page that was there already sends no scroll event.
    scrolls.set(entryId, top);
  }
};

const onPopState = (event: PopStateEvent): void => {
  if (ours.has(event)) {
    return;
  }
  event.stopImmediatePropagation();
  if (leaving) {
    // Whatever the entry, this page is not its own, and hears nothing of it.
    leave();
    return;
  }
  popped();
  keepKey();
  const signal = begin();
  const target = new URL(window.location.href);
  if (atPage()) {
    moveWithinPage();
    return;
  }
  if (!started) {
    // Its page would hydrate here, at the address the reader has left it for.
    leave();
    return;
  }
  void hold(target, signal, spotNow().key, () => {
    returning = true;
    if (idOf(history.state) === "") {
      // An entry the browser made: Vessel takes one with no id for a move on the page it is at.
      history.replaceState({ ...stateNow(), __blessID: String(Math.random()) }, "");
    }
    pop(history.state);
  });
};

/**
 * Whether the address is the document's: the one the server answered. Back to an older document's
 * entry, then Forward before it has loaded, changes it with no document loaded for it. React
 * Router loads the page again then too.
 */
const atDocument = (): boolean => {
  const answered = documentAddress();
  if (answered === undefined) {
    return true;
  }
  const { href } = new URL(answered, window.location.href);
  // What the stale-build guard added is out of the address already (app/layout.tsx).
  return keyOf(new URL(withoutReloadParam(href) ?? href, href)) === keyOf(window.location);
};

/**
 * Listens for clicks and Back and Forward. Called as the layout's module loads, which Vessel's
 * browser code waits for before it adds its own listeners, so these see each event first.
 */
export const listen = (): void => {
  for (const [id, top] of savedScrolls()) {
    scrolls.set(id, top);
  }
  // The document's page, before React commits it: its links work already.
  shown = keyOf(window.location);
  vesselPath = window.location.pathname;
  entryId = idOf(history.state);
  keepKey();
  if (atDocument()) {
    first = makeWhere(spotNow());
  } else {
    // Vessel shows the document's page meanwhile, at an entry that is not its own: it has a key no
    // entry has, so its editor writes nothing here.
    first = makeWhere({ ...spotNow(), key: newKey() });
    leave();
  }
  // The sidebar still answers the reader while Vessel waits for the next page.
  for (const type of ["toggle", "scroll"]) {
    document.addEventListener(
      type,
      (event) => {
        const sidebarOnScreen = document.querySelector(".docs-sidebar");
        if (handed && sidebarOnScreen !== null && event.composedPath().includes(sidebarOnScreen)) {
          keepSidebar();
        }
      },
      { capture: true, passive: true },
    );
  }
  window.fetch = heldFetch(window.fetch.bind(window));
  document.addEventListener("click", onClick);
  window.addEventListener("popstate", onPopState, { capture: true });
  // The browser may keep a document that was on its way out, and show it again for a Back.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && leaving) {
      leave();
    }
  });
  window.addEventListener(
    "scroll",
    () => {
      if (entryId !== "") {
        scrolls.set(entryId, window.scrollY);
      }
    },
    { passive: true },
  );
};

/**
 * A page is on screen, new or not: called by the layout as React commits it. `found` is false for
 * Vessel's own error screens, and the 404.
 */
export const committed = (found: boolean): void => {
  started = true;
  const address = keyOf(window.location);
  if (drawing !== undefined) {
    shown = drawing;
  } else if (handed && !busy()) {
    shown = opening;
    vesselMoved();
  }
  drawing = undefined;
  const settled = loads.get(shown)?.settled;
  failed = !found || (settled !== undefined && "status" in settled);
  // A Back may have left this page's entry before the page showed: its positions are no entry's.
  entryId = shown === address ? idOf(history.state) : "";
  const key = loads.get(shown)?.where.get().key;
  if (entryId !== "" && key !== undefined && key !== spotNow().key) {
    // Vessel made the entry, with an id alone; or its page was loaded again, for this editor's key.
    history.replaceState({ ...stateNow(), key }, "");
  }
  restoreSidebar();
  const top = scrolls.get(entryId);
  if (returning && top !== undefined) {
    // Vessel scrolls next, to the address's fragment even when the reader had moved on from it.
    queueMicrotask(() => {
      window.scrollTo({ top, behavior: "instant" });
    });
  }
  returning = false;
  // Unless a newer action runs, whose page this is not.
  if (handed && !busy()) {
    handed = false;
    sidebar = undefined;
    setPending(false);
  }
};
