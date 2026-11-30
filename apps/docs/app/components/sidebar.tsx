// The sidebar: the navigation's sections and their pages (Query.navigation), then the changelog.
// Every docs route spreads `sidebar_navigation` into its own query, so the sidebar is part of the
// route's one preloaded response (the SSR contract) and needs no request of its own.
import { graphql, useFragment } from "react-relay";
import { NavLink } from "react-router";

import type { sidebar_navigation$key } from "../../src/generated/relay/sidebar_navigation.graphql.ts";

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
  return (
    <nav className="sidebar" aria-label="Documentation">
      {(data.navigation ?? []).map((section) => (
        <section key={section.id} className="sidebar-section">
          <h2 className="sidebar-title">{section.title}</h2>
          <ul className="sidebar-pages">
            {(section.pages?.edges ?? []).map((edge) =>
              edge.node === null || edge.node === undefined ? null : (
                <li key={edge.node.id}>
                  <NavLink to={`/docs/${edge.node.slug ?? ""}`} className="sidebar-link">
                    {edge.node.title}
                  </NavLink>
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
      <section className="sidebar-section">
        <ul className="sidebar-pages">
          <li>
            <NavLink to="/changelog" className="sidebar-link">
              Changelog
            </NavLink>
          </li>
        </ul>
      </section>
    </nav>
  );
}
