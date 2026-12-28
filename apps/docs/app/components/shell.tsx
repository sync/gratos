// What every page shows around its content (docs/plan.html, "Design"): a skip link, the slim header
// (the logo, the version, the site's links (Docs, Changelog, Playground, Compile), search with its
// ⌘K palette, the theme control and GitHub), the navigation drawer, the footer, which credits
// Grats in one line and links to /license, where Grats' MIT notice is quoted whole
// (docs/plan.html, "Content": Credit), and the live region.
//
// Both hosts of the site render it: React Router's root (app/root.tsx) and Vessel's layout
// (apps/docs-vessel). So do the inline scripts, which must run before the page's first paint.
import type { ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigation } from "react-router";

import { GITHUB, VERSION } from "../site.ts";
import { bootScript } from "./boot.ts";
import { DrawerDialog, DrawerProvider, MenuButton } from "./drawer.tsx";
import { Logo } from "./logo.tsx";
import { platformScript, SearchPalette } from "./searchPalette.tsx";
import { StaleBuildNotice } from "./staleBuild.tsx";
import { ThemeControl, themeScript } from "./theme.tsx";

/** The scripts that run before the page paints. */
export function BootScripts() {
  return (
    <>
      {/* The theme's boot script: it must run before the body paints. */}
      <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      {/* Which shortcut the search button shows (⌘K or Ctrl K), before the body paints. */}
      <script dangerouslySetInnerHTML={{ __html: platformScript }} />
      {/* The skip link, and the compile playground's link with code, before the body paints. */}
      <script dangerouslySetInnerHTML={{ __html: bootScript }} />
    </>
  );
}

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

/**
 * The site's own links: in the header on a wide screen, in the drawer on a narrow one. "Docs" is
 * marked active on every docs page, not only its first.
 */
function SiteLinks() {
  const inDocs = useLocation().pathname.startsWith("/docs/");
  return (
    <>
      <NavLink
        to="/docs/getting-started"
        className={({ isActive }) => (isActive || inDocs ? "active" : undefined)}
      >
        Docs
      </NavLink>
      <NavLink to="/changelog">Changelog</NavLink>
      <NavLink to="/playground">Playground</NavLink>
      <NavLink to="/compile">Compile</NavLink>
    </>
  );
}

function GitHubLink() {
  return (
    <a className="github-link" href={GITHUB}>
      {/* The GitHub mark (Octicons' mark-github, MIT), for a link to GitHub. */}
      <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" fill="currentColor">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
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
        <div className="site-tools">
          <SearchPalette />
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

/** The page's body, around its route (`children`). */
export function Shell({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <DrawerProvider>
        <NavigationProgress />
        <Header />
        <StaleBuildNotice />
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
    </>
  );
}

/** What a page that does not exist, or that failed, shows. */
export function ErrorPage({ notFound }: { readonly notFound: boolean }) {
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
