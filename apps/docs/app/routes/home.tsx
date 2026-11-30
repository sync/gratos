// The home page, following the SSR contract (app/relay/preloaded.ts): what Gratos is, the
// documentation's sections with their pages, and the latest release.
import { graphql, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { Link, useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { homeQuery } from "../../src/generated/relay/homeQuery.graphql.ts";
import { clientEnvironment } from "../relay/environment.ts";
import { loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query homeQuery {
    navigation {
      id
      title
      pages(first: 50) {
        edges {
          node {
            id
            slug
            title
            description
          }
        }
      }
    }
    changelog(first: 1) {
      edges {
        node {
          id
          version
        }
      }
    }
  }
`;

export const loader = ({ request, context }: LoaderFunctionArgs) =>
  preload<homeQuery>(context, request, query, {});

export const clientLoader = ({
  request,
}: ClientLoaderFunctionArgs): Promise<QueryData<homeQuery>> =>
  loadInitial<homeQuery>(clientEnvironment(), query, {}, request.signal);

function HomeView({ queryRef }: { readonly queryRef: PreloadedQuery<homeQuery> }) {
  const { navigation, changelog } = usePreloadedQuery<homeQuery>(query, queryRef);
  const latest = changelog?.edges?.[0]?.node;
  return (
    <main className="home">
      <section className="hero">
        <h1>Gratos</h1>
        <p className="hero-lede">
          A GraphQL schema from your TypeScript, with Effect resolvers, and a server that streams.
        </p>
        <p>
          Gratos is <a href="https://grats.capt.dev">Grats</a> on TypeScript 7, taught to read{" "}
          <code>Effect.Effect</code> and <code>Stream.Stream</code>, with <code>gratos-server</code>
          : a small GraphQL-over-HTTP server with <code>@defer</code>, <code>@stream</code>,
          subscriptions over SSE, and an Effect layer. This site is a Gratos server too, and Relay
          reads it.
        </p>
        <p className="hero-actions">
          <Link to="/docs/getting-started" className="button">
            Get started
          </Link>
          {latest === null || latest === undefined ? null : (
            <Link to="/changelog" className="button-secondary">
              Latest release: {latest.version}
            </Link>
          )}
        </p>
      </section>
      <section className="home-sections" aria-label="Documentation">
        {(navigation ?? []).map((section) => (
          <section key={section.id} className="home-section">
            <h2>{section.title}</h2>
            <ul>
              {(section.pages?.edges ?? []).map((edge) =>
                edge.node === null || edge.node === undefined ? null : (
                  <li key={edge.node.id}>
                    <Link to={`/docs/${edge.node.slug ?? ""}`}>{edge.node.title}</Link>
                    <p>{edge.node.description}</p>
                  </li>
                ),
              )}
            </ul>
          </section>
        ))}
      </section>
    </main>
  );
}

export default function Home() {
  const loaderData = useLoaderData<QueryData<homeQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <HomeView queryRef={queryRef} />;
}
