// The document: a skip link, the slim header (the logo, the version, the site's links, the theme
// control and GitHub; search is D6's), the route, and the footer, which credits Grats in one line
// and links to /license, where Grats' MIT notice is quoted whole (docs/plan.html, "Content":
// Credit). Below the desktop breakpoint, the header's menu button opens the navigation drawer.
//
// The theme is applied before first paint by an inline script in <head> (app/components/theme.tsx),
// which sets the root's data-theme: React leaves those attributes alone (suppressHydrationWarning
// on <html>).
//
// Each route renders its own <title>, which React hoists into <head>.
//
// While a client navigation is pending, the current page stays on screen (each clientLoader waits
// for the next page's initial payload, app/relay/preloaded.ts) and a slim bar runs along the top.
import { useEffect } from "react";
import type { ReactNode } from "react";
import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  NavLink,
  Outlet,
  Scripts,
  ScrollRestoration,
  useNavigation,
} from "react-router";
import type { LinksFunction } from "react-router";

import bodyFont from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url";
import displayFont from "@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2?url";

import { DrawerDialog, DrawerProvider, MenuButton } from "./components/drawer.tsx";
import { Logo } from "./components/logo.tsx";
import { ThemeControl, themeScript } from "./components/theme.tsx";
import stylesheet from "./styles/site.css?url";
import { GITHUB, VERSION } from "./site.ts";

export const links: LinksFunction = () => [
  { rel: "preload", href: bodyFont, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
  { rel: "preload", href: displayFont, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
  { rel: "stylesheet", href: stylesheet },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
];

/** A slim bar along the top of the window while a navigation is pending. */
function NavigationProgress() {
  const pending = useNavigation().state !== "idle";
  return pending ? (
    <div
      className="navigation-progress"
      role="progressbar"
      aria-label="Loading the page"
      data-testid="navigation-progress"
    />
  ) : null;
}

/** The site's own links: in the header on a wide screen, in the drawer on a narrow one. */
function SiteLinks() {
  return (
    <>
      <NavLink to="/docs/getting-started">Docs</NavLink>
      <NavLink to="/changelog">Changelog</NavLink>
      <NavLink to="/demo/getting-started">Demo</NavLink>
      <NavLink to="/live">Live</NavLink>
    </>
  );
}

function GitHubLink() {
  return (
    <a className="github-link" href={GITHUB}>
      <svg
        viewBox="0 0 20 20"
        width="18"
        height="18"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6.5 13.5 3 10l3.5-3.5M13.5 6.5 17 10l-3.5 3.5M11.25 4.5l-2.5 11" />
      </svg>
      <span>GitHub</span>
    </a>
  );
}

function Header() {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <MenuButton />
        <Link to="/" className="site-logo" aria-label="Gratos">
          <Logo />
        </Link>
        <Link to="/changelog" className="site-version">
          v{VERSION}
          <span className="visually-hidden">, the changelog</span>
        </Link>
        <nav className="site-nav" aria-label="Site">
          <SiteLinks />
        </nav>
        {/* Search goes here (D6). */}
        <div className="site-tools">
          <ThemeControl />
          <GitHubLink />
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <p>
        Based on <a href="https://github.com/captbaritone/grats">Grats</a> by Jordan Eldredge ·{" "}
        <Link to="/license">MIT License</Link>
      </p>
    </footer>
  );
}

export function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {/* The theme's boot script: it must run before the body paints. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <meta name="color-scheme" content="light dark" />
        <meta
          name="description"
          content="Gratos builds a GraphQL schema from your TypeScript, with Effect resolvers and a server that streams."
        />
        <Meta />
        <Links />
      </head>
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        <DrawerProvider>
          <NavigationProgress />
          <Header />
          <DrawerDialog
            header={
              <Link to="/" className="site-logo" aria-label="Gratos">
                <Logo />
              </Link>
            }
          >
            <nav className="drawer-site" aria-label="Site (menu)">
              <SiteLinks />
              <a href={GITHUB}>GitHub</a>
            </nav>
          </DrawerDialog>
          {children}
        </DrawerProvider>
        <Footer />
        <div id="announcer" className="visually-hidden" role="status" aria-live="polite" />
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
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <main className="error-page" id="content" tabIndex={-1}>
      <title>{notFound ? "Not found · Gratos" : "Error · Gratos"}</title>
      <p className="eyebrow">{notFound ? "404" : "Error"}</p>
      <h1>{notFound ? "Not found" : "Something went wrong"}</h1>
      <p>
        {notFound ? "There is no page at this address." : "The page could not be rendered."}{" "}
        <Link to="/">Back to the home page</Link>.
      </p>
    </main>
  );
}
