// The site's shell around every page (apps/docs/app/components/shell.tsx), with the browser's one
// Relay environment, or the document's on the server. Vessel keeps it mounted across navigations.
import { isValidElement, useEffect, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { RelayEnvironmentProvider } from "react-relay";

import "../lib/shellArtifacts.ts";
import { BootScripts, ErrorPage, Shell } from "../../docs/app/components/shell.tsx";
import { clientEnvironment, createServerEnvironment } from "../../docs/app/relay/environment.ts";
import { withoutReloadParam } from "../../docs/app/reload.ts";
import "../../docs/app/styles/site.css";
import { committed, listen } from "../lib/navigate.ts";
import { At } from "../lib/router.tsx";
import type { Place } from "../lib/router.tsx";

const browser = typeof window !== "undefined";
if (browser) {
  // A page the stale-build guard loaded again carries `_reload` in its address (app/reload.ts).
  const address = withoutReloadParam(window.location.href);
  if (address !== undefined) {
    history.replaceState(history.state, "", address);
  }
  listen();
}

const NOWHERE: Place = { pathname: "", search: "", params: {} };

/** The page's place, from its loader's data (lib/server.server.ts): Vessel gives a layout none. */
const placeOf = (page: ReactNode): Place =>
  isValidElement<{ readonly data?: { readonly place?: Place } | null }>(page)
    ? (page.props.data?.place ?? NOWHERE)
    : NOWHERE;

/** The fonts to preload, from the document's page's data (lib/fonts.server.ts). */
const fontsOf = (page: ReactNode): ReadonlyArray<string> =>
  isValidElement<{ readonly data?: { readonly fonts?: ReadonlyArray<string> } | null }>(page)
    ? (page.props.data?.fonts ?? [])
    : [];

/** Vessel's own screen for a request that failed, which the site's error page replaces. */
const failureOf = (page: ReactNode): { readonly status: unknown } | undefined =>
  isValidElement<{ readonly status?: unknown; readonly detail?: unknown }>(page) &&
  typeof page.props.detail === "string"
    ? { status: page.props.status }
    : undefined;

// An effect the server skips without warning.
const useCommit = browser ? useLayoutEffect : useEffect;

export default function Layout({ children }: { readonly children: ReactNode }) {
  const [environment] = useState(() => (browser ? clientEnvironment() : createServerEnvironment()));
  // Each page Vessel shows is a new child.
  const place = placeOf(children);
  const failure = failureOf(children);
  useCommit(() => {
    committed(place !== NOWHERE);
  }, [children]);
  useEffect(() => {
    // Hydrated: the browser tests wait for this before they look at the network.
    document.documentElement.dataset["hydrated"] = "true";
  }, []);
  return (
    <RelayEnvironmentProvider environment={environment}>
      <meta name="color-scheme" content="light dark" />
      <meta
        name="description"
        content="Gratos builds a GraphQL schema from your TypeScript, with Effect resolvers and a server that streams."
      />
      {fontsOf(children).map((font) => (
        <link
          key={font}
          rel="preload"
          href={font}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      ))}
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <BootScripts />
      <At place={place}>
        <Shell>
          {failure === undefined ? children : <ErrorPage notFound={failure.status === 404} />}
        </Shell>
      </At>
    </RelayEnvironmentProvider>
  );
}
