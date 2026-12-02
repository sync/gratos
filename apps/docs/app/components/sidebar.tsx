// The sidebar: the navigation's sections and their pages (Query.navigation), then the changelog,
// the playground and the compile playground.
// Every docs route spreads `sidebar_navigation` into its own query, so the sidebar is part of the
// route's one preloaded response (the SSR contract) and needs no request of its own.
//
// Each section is a collapsible group (<details>), open when it holds the current page (the reader
// may open or close any; a navigation opens the current page's again). A group's first page with the group's own title is its "Overview". The sidebar scrolls on its own, in the desktop column and in the drawer,
// and the current page's link is scrolled into view within it: on a navigation, and when the
// drawer opens.
import { useEffect, useRef } from "react";
import { graphql, useFragment } from "react-relay";
import { NavLink, useLocation } from "react-router";

import type { sidebar_navigation$key } from "../../src/generated/relay/sidebar_navigation.graphql.ts";

/**
 * Whether NavLink marks a link to `to` active at `pathname`: the same path or one below it, with
 * no regard to case or a trailing slash (React Router's NavLink, without `end`).
 */
const isActivePath = (pathname: string, to: string): boolean => {
  const location = pathname.toLowerCase();
  const target = to.toLowerCase().replace(/(?<=.)\/$/, "");
  return location === target || location.startsWith(`${target}/`);
};

/** Scrolls the active link into view within its scrolling ancestor, and never the window. */
const revealActive = (nav: HTMLElement) => {
  const link = nav.querySelector<HTMLElement>(".sidebar-link.active");
  const scroller = nav.closest<HTMLElement>(".docs-sidebar, .drawer");
  if (link === null || scroller === null || link.getClientRects().length === 0) {
    return;
  }
  const box = scroller.getBoundingClientRect();
  const target = link.getBoundingClientRect();
  if (target.top < box.top || target.bottom > box.bottom) {
    scroller.scrollTop += target.top - box.top - (box.height - target.height) / 2;
  }
};

export function Sidebar({ query }: { readonly query: sidebar_navigation$key }) {
  const data = useFragment(
    graphql`
      fragment sidebar_navigation on Query {
        navigation {
          id
          title
          pages(first: 50) {
            edges {
              node {
                id
                slug
                title
              }
            }
          }
        }
      }
    `,
    query,
  );
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);
  // On every navigation, the current page's group opens (a group the reader closed included: its
  // `open` prop may not change, so React would leave it closed), then its link scrolls into view.
  useEffect(() => {
    if (nav.current === null) {
      return;
    }
    const group = nav.current.querySelector(".sidebar-link.active")?.closest("details");
    if (group !== null && group !== undefined) {
      group.open = true;
    }
    revealActive(nav.current);
  }, [pathname]);
  return (
    <nav className="sidebar" aria-label="Documentation" ref={nav}>
      {(data.navigation ?? []).map((section) => {
        const pages = (section.pages?.edges ?? []).flatMap((edge) =>
          edge.node === null || edge.node === undefined ? [] : [edge.node],
        );
        const current = pages.some((page) => isActivePath(pathname, `/docs/${page.slug ?? ""}`));
        return (
          <details key={section.id} className="sidebar-section sidebar-group" open={current}>
            <summary className="sidebar-title">{section.title}</summary>
            <ul className="sidebar-pages">
              {pages.map((page, index) => (
                <li key={page.id}>
                  <NavLink to={`/docs/${page.slug ?? ""}`} className="sidebar-link">
                    {index === 0 && page.title === section.title ? "Overview" : page.title}
                  </NavLink>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      <section className="sidebar-section">
        <ul className="sidebar-pages">
          <li>
            <NavLink to="/changelog" className="sidebar-link">
              Changelog
            </NavLink>
          </li>
          <li>
            <NavLink to="/playground" className="sidebar-link">
              Playground
            </NavLink>
          </li>
          <li>
            <NavLink to="/compile" className="sidebar-link">
              Compile
            </NavLink>
          </li>
        </ul>
      </section>
    </nav>
  );
}
