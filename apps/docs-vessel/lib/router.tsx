// What the site uses of react-router, on Vessel (tsconfig.json's `paths` puts it in react-router's
// place). It exports only that, typed by the real package, so a page that starts using something
// else fails this app's type check.
//
// Where the page is comes from its own loader's data (Place), which Vessel gives the page and the
// layout reads off its child (app/layout.tsx): the server and the browser render the same links as
// active. Navigations run through lib/navigate.ts.
import {
  createContext as createReactContext,
  startTransition,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode, SubmitEvent } from "react";
import { Link as VesselLink } from "vessel-react";
import type {
  ClientLoaderFunctionArgs as RealClientLoaderFunctionArgs,
  FormProps as RealFormProps,
  LinkProps as RealLinkProps,
  LoaderFunctionArgs as RealLoaderFunctionArgs,
  Location,
  Navigation,
  NavLinkRenderProps,
  Params,
} from "#react-router";

import { capQuery } from "../../docs/src/services/searchQuery.ts";
import { navigate, navigation, onScreen } from "./navigate.ts";
import { makeWhere } from "./where.ts";
import type { Spot, Where } from "./where.ts";

/** Where a page is. */
export interface Place {
  readonly pathname: string;
  readonly search: string;
  readonly params: Readonly<Record<string, string>>;
}

const PlaceContext = createReactContext<Place>({ pathname: "", search: "", params: {} });
const DataContext = createReactContext<unknown>(undefined);
const SpotContext = createReactContext<Spot | undefined>(undefined);

/** Puts what is inside at `place`. */
export function At({ place, children }: { readonly place: Place; readonly children: ReactNode }) {
  return <PlaceContext value={place}>{children}</PlaceContext>;
}

/** Gives a route its loader's data. */
export function WithData({
  data,
  children,
}: {
  readonly data: unknown;
  readonly children: ReactNode;
}) {
  return <DataContext value={data}>{children}</DataContext>;
}

/** The spot of a page on the server, whose address has no fragment there. */
export const serverWhere = (search: string): Where =>
  makeWhere({ key: "default", search, hash: "" });

/**
 * Tells a route where it is on its page, now and as the reader moves on it. A move renders after the
 * browser's own `hashchange`, as React Router's do: in a transition, and in a task of its own, since
 * React renders one at once from a `popstate` event and from its microtasks.
 */
export function OnScreen({
  where,
  children,
}: {
  readonly where: Where;
  readonly children: ReactNode;
}) {
  const { pathname } = useContext(PlaceContext);
  const [spot, setSpot] = useState(where.get);
  useLayoutEffect(() => {
    const leave = onScreen(pathname, where);
    const unsubscribe = where.subscribe(() => {
      setTimeout(() => {
        startTransition(() => {
          setSpot(where.get());
        });
      });
    });
    // oxlint-disable-next-line react/set-state-in-effect -- the page may have moved after it was rendered and before it subscribed.
    setSpot(where.get());
    return () => {
      unsubscribe();
      leave();
    };
  }, [pathname, where]);
  return <SpotContext value={spot}>{children}</SpotContext>;
}

export const useLocation = (): Pick<Location, "pathname" | "search" | "hash" | "key"> => {
  const place = useContext(PlaceContext);
  const spot = useContext(SpotContext);
  const { pathname } = place;
  const { search, hash, key } = spot ?? { search: place.search, hash: "", key: "default" };
  return useMemo(() => ({ pathname, search, hash, key }), [pathname, search, hash, key]);
};

export const useSearchParams = (): readonly [URLSearchParams] => {
  const { search } = useLocation();
  return useMemo(() => [new URLSearchParams(search)] as const, [search]);
};

export const useParams = (): Readonly<Params> => useContext(PlaceContext).params;

export const useLoaderData = <T,>(): T => {
  const data = useContext(DataContext);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as React Router's own: the route names its loader's type.
  return data as T;
};

export const useNavigation = (): Pick<Navigation, "state"> =>
  useSyncExternalStore(navigation.subscribe, navigation.get, navigation.server);

export const useNavigate = (): ((to: string) => void) => navigate;

type LinkProps = Omit<RealLinkProps, "to"> & { readonly to: string };

export function Link({ to, ...rest }: LinkProps) {
  return <VesselLink {...rest} href={to} />;
}

type NavLinkProps = Omit<LinkProps, "className"> & {
  readonly className?:
    | string
    | ((state: Pick<NavLinkRenderProps, "isActive">) => string | undefined);
};

/** Marks its link active at its path and below it, whatever the case, as React Router's does. */
export function NavLink({ to, className, ...rest }: NavLinkProps) {
  const current = useLocation().pathname.toLowerCase();
  const target = to.toLowerCase().replace(/(?<=.)\/$/, "");
  const isActive = current === target || current.startsWith(`${target}/`);
  const name =
    typeof className === "function"
      ? className({ isActive })
      : [className, isActive ? "active" : undefined].filter(Boolean).join(" ");
  return (
    <VesselLink
      aria-current={isActive ? "page" : undefined}
      {...rest}
      href={to}
      className={name === "" ? undefined : name}
    />
  );
}

type FormProps = Omit<RealFormProps, "action" | "method" | "onSubmit"> & {
  readonly action: string;
  readonly method: "get";
};

/**
 * A GET form: the browser's own without JavaScript, a navigation with it. Vessel refuses an address
 * over 8 KB (a 414), so a value is cut here as the server cuts it: the site's one form is search's.
 */
export function Form({ action, ...rest }: FormProps) {
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      query.append(name, capQuery((typeof value === "string" ? value : value.name).trim()));
    }
    navigate(`${action}?${query.toString()}`);
  };
  return <form {...rest} action={action} onSubmit={submit} />;
}

/** What a loader throws to answer a status: the Response Vessel answers with. */
export const data = (body: string, init: { readonly status: number }): Response =>
  new Response(body, init);

export interface RouterContext<T> {
  readonly value?: T;
}

/** A key of a loader's context (React Router's createContext). */
export const createContext = <T,>(): RouterContext<T> => ({});

/** A loader's context, which holds one value: the GraphQL route (lib/server.server.ts). */
export class RouterContextProvider {
  readonly #values = new Map<RouterContext<unknown>, unknown>();

  set<T>(key: RouterContext<T>, value: T): void {
    this.#values.set(key, value);
  }

  get<T>(key: RouterContext<T>): T {
    if (!this.#values.has(key)) {
      throw new Error("No value found for context");
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- set stored a T under this key.
    return this.#values.get(key) as T;
  }
}

export interface LoaderFunctionArgs extends Pick<RealLoaderFunctionArgs, "request" | "params"> {
  readonly context: Readonly<RouterContextProvider>;
}

export type ClientLoaderFunctionArgs = Pick<RealClientLoaderFunctionArgs, "request" | "params">;

export type { ClientInstrumentation } from "#react-router";
