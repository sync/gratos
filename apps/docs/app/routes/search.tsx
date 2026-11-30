// The search page, /search?q=… (docs/plan.html D6): Query.search's ranked matches, with their
// snippets, following the SSR contract (app/relay/preloaded.ts). Its form is a plain GET form, so
// the page works without JavaScript: the server loader runs the query in process and the HTML is
// complete. With JavaScript, submitting the form navigates on the client, and the clientLoader
// loads the query over /graphql. The palette's "See all results" opens it. A failed search (its
// payload has errors, or no search) answers a 500 from either loader, never "No page matches".
import { graphql, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { data, Form, Link, useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { searchQuery } from "../../src/generated/relay/searchQuery.graphql.ts";
import { DocsLayout } from "../components/docsLayout.tsx";
import { Marked } from "../components/marked.tsx";
import { clientEnvironment } from "../relay/environment.ts";
import { failed, found, loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import { hitPath } from "../search/session.ts";
import { capQuery } from "../../src/services/searchQuery.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query searchQuery($query: String!) {
    search(query: $query) {
      query
      hits {
        title
        pageTitle
        section
        url
        snippet
      }
    }
    ...sidebar_navigation
  }
`;

/** The query a URL asks for: its `q`, trimmed, cut to the length the server reads. */
const queryOf = (url: string): string =>
  capQuery((new URL(url).searchParams.get("q") ?? "").trim()).trim();

/**
 * The loaded query, or a 500: both loaders check the same way. Query.search always answers (an
 * empty list when nothing matches), so a null search is a failed one, never "No page matches".
 */
const searched = <D extends QueryData<searchQuery>>(loaded: D): D => {
  if (failed(loaded) || !found(loaded, "search")) {
    if ("ref" in loaded) {
      loaded.ref.dispose();
    }
    // oxlint-disable-next-line typescript/only-throw-error -- a loader answers a status this way.
    throw data("The search failed.", { status: 500 });
  }
  return loaded;
};

export const loader = async ({ request, context }: LoaderFunctionArgs) =>
  searched(await preload<searchQuery>(context, request, query, { query: queryOf(request.url) }));

export const clientLoader = async ({
  request,
}: ClientLoaderFunctionArgs): Promise<QueryData<searchQuery>> =>
  searched(
    await loadInitial<searchQuery>(
      clientEnvironment(),
      query,
      { query: queryOf(request.url) },
      request.signal,
    ),
  );

function SearchView({ queryRef }: { readonly queryRef: PreloadedQuery<searchQuery> }) {
  const response = usePreloadedQuery<searchQuery>(query, queryRef);
  const asked = queryRef.variables.query;
  const hits = (response.search?.hits ?? []).flatMap((hit) =>
    hit !== null && typeof hit.title === "string" && typeof hit.url === "string"
      ? [{ ...hit, title: hit.title, url: hit.url }]
      : [],
  );
  return (
    <DocsLayout query={response}>
      <title>{asked === "" ? "Search · Gratos" : `${asked}: search · Gratos`}</title>
      <article className="page search-page">
        <header className="page-header">
          <p className="eyebrow page-section">Search</p>
          <h1 data-testid="title">{asked === "" ? "Search the docs" : `Results for “${asked}”`}</h1>
        </header>
        <Form method="get" action="/search" className="search-form" role="search">
          <label htmlFor="search-page-query" className="visually-hidden">
            Search the documentation
          </label>
          {/* Keyed by the query, so a new search shows its own query. */}
          <input
            key={asked}
            id="search-page-query"
            type="search"
            name="q"
            defaultValue={asked}
            placeholder="Search the docs"
            autoComplete="off"
            enterKeyHint="search"
          />
          <button type="submit" className="button button-primary">
            Search
          </button>
        </Form>
        {asked === "" ? null : (
          <p className="search-count" data-testid="search-count">
            {hits.length === 0
              ? "No page matches."
              : hits.length === 1
                ? "1 result."
                : `${hits.length} results, best first.`}
          </p>
        )}
        <ol className="search-results" data-testid="search-results">
          {hits.map((hit) => {
            const path = hitPath({
              ...hit,
              pageTitle: hit.pageTitle ?? hit.title,
              section: hit.section ?? "",
            });
            return (
              <li key={hit.url} className="search-result">
                {/* One link: the title, its breadcrumb, and its snippet. */}
                <Link to={hit.url} className="search-result-link">
                  <span className="search-result-title">
                    <Marked text={hit.title} query={asked} />
                  </span>
                  {path === hit.title ? null : <span className="search-hit-path">{path}</span>}
                  {hit.snippet === null || hit.snippet === undefined ? null : (
                    <span
                      className="search-hit-snippet"
                      // Escaped by the server (SearchIndex's snippetOf): text and <mark> only.
                      dangerouslySetInnerHTML={{ __html: hit.snippet }}
                    />
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
      </article>
    </DocsLayout>
  );
}

export default function SearchRoute() {
  const loaderData = useLoaderData<QueryData<searchQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <SearchView queryRef={queryRef} />;
}
