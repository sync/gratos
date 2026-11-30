// The document: a slim header, the route, and the footer, which credits Grats in one line and
// links to /license, where Grats' MIT notice is quoted whole (docs/plan.html, "Content": Credit). The stylesheet is plain until D5's design.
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

import stylesheet from "./styles/site.css?url";

export const links: LinksFunction = () => [{ rel: "stylesheet", href: stylesheet }];

/** A slim bar along the top of the window while a navigation is pending. D5 designs it. */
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

function Header() {
  return (
    <header className="site-header">
      <Link to="/" className="site-logo">
        Gratos
      </Link>
      <nav className="site-nav" aria-label="Site">
        <NavLink to="/docs/getting-started">Docs</NavLink>
        <NavLink to="/changelog">Changelog</NavLink>
        <NavLink to="/demo/getting-started">Demo</NavLink>
        <NavLink to="/live">Live</NavLink>
        <a href="https://github.com/sync/gratos">GitHub</a>
      </nav>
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
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Gratos</title>
        <Meta />
        <Links />
      </head>
      <body>
        <NavigationProgress />
        <Header />
        {children}
        <Footer />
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
    <main className="error">
      <h1>{notFound ? "Not found" : "Something went wrong"}</h1>
      <p>
        {notFound ? "There is no page at this address." : "The page could not be rendered."}{" "}
        <Link to="/">Back to the home page</Link>.
      </p>
    </main>
  );
}
