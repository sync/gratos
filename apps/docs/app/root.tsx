// The document: a slim header, the route, and the footer, which carries Grats' MIT notice
// (packages/gratos/LICENSE, read at build time): Gratos is based on Grats, and its docs adapt
// Grats' own (docs/plan.html, "Content": Credit). The stylesheet is plain until D5's design.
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
} from "react-router";
import type { LinksFunction } from "react-router";

import gratsLicense from "../../../packages/gratos/LICENSE?raw";
import stylesheet from "./styles/site.css?url";

export const links: LinksFunction = () => [{ rel: "stylesheet", href: stylesheet }];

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
        Gratos is based on <a href="https://github.com/captbaritone/grats">Grats</a>, by Jordan
        Eldredge, and its documentation adapts Grats&apos; own. Grats is used under the MIT License:
      </p>
      <pre className="license" data-testid="grats-license">
        {gratsLicense}
      </pre>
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
