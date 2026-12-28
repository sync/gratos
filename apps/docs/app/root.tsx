// The document: its head, and the site's shell around the route (app/components/shell.tsx).
//
// Its static imports are listed in vite.config.ts's ROOT_SHARED (the `shared` chunk): keep both
// in step.
//
// The theme is applied before first paint by an inline script in <head> (app/components/theme.tsx),
// which sets the root's data-theme: React leaves those attributes alone (suppressHydrationWarning
// on <html>).
//
// "Skip to content" moves focus without changing the address, and a compile playground link with
// code hides the example the server rendered until the editor takes the code: both by an inline
// script in <head> (app/components/boot.ts).
//
// Each route renders its own <title>, which React hoists into <head>.
//
// While a client navigation is pending, the current page stays on screen (each clientLoader waits
// for the next page's initial payload, app/relay/preloaded.ts) and a slim bar runs along the top.
// A navigation an old tab cannot make after a deploy shows a notice below the header instead
// (app/components/staleBuild.tsx).
import { useEffect } from "react";
import type { ReactNode } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";
import type { LinksFunction } from "react-router";

import bodyFont from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url";
import displayFont from "@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2?url";

import { BootScripts, ErrorPage, Shell } from "./components/shell.tsx";
import stylesheet from "./styles/site.css?url";

export const links: LinksFunction = () => [
  { rel: "preload", href: bodyFont, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
  { rel: "preload", href: displayFont, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
  { rel: "stylesheet", href: stylesheet },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
];

export function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <BootScripts />
        <meta name="color-scheme" content="light dark" />
        <meta
          name="description"
          content="Gratos builds a GraphQL schema from your TypeScript, with Effect resolvers and a server that streams."
        />
        <Meta />
        <Links />
      </head>
      <body>
        <Shell>{children}</Shell>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  useEffect(() => {
    // Hydrated: the browser tests wait for this before they look at the network.
    document.documentElement.dataset["hydrated"] = "true";
  }, []);
  return <Outlet />;
}

export function ErrorBoundary({ error }: { readonly error: unknown }) {
  return <ErrorPage notFound={isRouteErrorResponse(error) && error.status === 404} />;
}
