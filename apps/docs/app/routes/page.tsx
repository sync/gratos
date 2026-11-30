// A page of the documentation, following the SSR contract (app/relay/preloaded.ts): the server
// loader preloads its query in process, the clientLoader loads it over /graphql. The page's body
// is HTML from the content index, highlighted at build time. Two panels are deferred: the related
// pages, and the resolver behind the page (its TypeScript and its schema), so on client navigation
// the page renders first and they arrive after it.
import { Suspense } from "react";
import { graphql, useFragment, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { data, Link, useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { page_related$key } from "../../src/generated/relay/page_related.graphql.ts";
import type { page_resolver$key } from "../../src/generated/relay/page_resolver.graphql.ts";
import type { pageQuery } from "../../src/generated/relay/pageQuery.graphql.ts";
import { DocsLayout } from "../components/docsLayout.tsx";
import { Html, Prose } from "../components/html.tsx";
import { clientEnvironment } from "../relay/environment.ts";
import { failed, found, loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query pageQuery($slug: String!) {
    page(slug: $slug) {
      id
      title
      html
      section {
        title
      }
      headings {
        id
        depth
        text
        anchor
      }
      previous {
        slug
        title
      }
      next {
        slug
        title
      }
      ...page_related @defer
      ...page_resolver @defer
    }
    ...sidebar_navigation
  }
`;

/** The loaded query, or the status a missing page answers: both loaders check the same way. */
const pageFound = <D extends QueryData<pageQuery>>(loaded: D): D => {
  if (!found(loaded, "page")) {
    if ("ref" in loaded) {
      loaded.ref.dispose();
    }
    // A null page with errors is a failed lookup (the server's fault); without, an absent page.
    // oxlint-disable-next-line typescript/only-throw-error -- a loader answers a status this way.
    throw failed(loaded)
      ? data("The page could not be loaded.", { status: 500 })
      : data("No such page.", { status: 404 });
  }
  return loaded;
};

export const loader = async ({ request, params, context }: LoaderFunctionArgs) =>
  pageFound(await preload<pageQuery>(context, request, query, { slug: params["slug"] ?? "" }));

export const clientLoader = async ({ request, params }: ClientLoaderFunctionArgs) =>
  pageFound(
    await loadInitial<pageQuery>(
      clientEnvironment(),
      query,
      { slug: params["slug"] ?? "" },
      request.signal,
    ),
  );

function Related({ page }: { readonly page: page_related$key }) {
  const data = useFragment(
    graphql`
      fragment page_related on Page {
        related(first: 3) {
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
    `,
    page,
  );
  const edges = data.related?.edges ?? [];
  return (
    <ul className="related-pages" data-testid="related">
      {edges.map((edge) =>
        edge.node === null || edge.node === undefined ? null : (
          <li key={edge.node.id}>
            <Link to={`/docs/${edge.node.slug ?? ""}`}>{edge.node.title}</Link>
            <p>{edge.node.description}</p>
          </li>
        ),
      )}
    </ul>
  );
}

function Resolver({ page }: { readonly page: page_resolver$key }) {
  const data = useFragment(
    graphql`
      fragment page_resolver on Page {
        resolver {
          id
          file
          typescriptHtml
          sdlFile
          sdlHtml
        }
      }
    `,
    page,
  );
  const resolver = data.resolver;
  if (resolver === null || resolver === undefined) {
    return null;
  }
  return (
    <figure className="code-sample" data-testid="resolver">
      <div className="code-sample-pane" data-lang="ts">
        <figcaption>{resolver.file}</figcaption>
        <Html html={resolver.typescriptHtml ?? ""} />
      </div>
      <div className="code-sample-pane" data-lang="graphql">
        <figcaption>{resolver.sdlFile}</figcaption>
        <Html html={resolver.sdlHtml ?? ""} />
      </div>
    </figure>
  );
}

function PageView({ queryRef }: { readonly queryRef: PreloadedQuery<pageQuery> }) {
  const response = usePreloadedQuery<pageQuery>(query, queryRef);
  const { page } = response;
  if (page === null || page === undefined) {
    return (
      <DocsLayout query={response}>
        <h1>No such page</h1>
        <p>
          <Link to="/docs/getting-started">Start from Getting started</Link>.
        </p>
      </DocsLayout>
    );
  }
  const headings = page.headings ?? [];
  return (
    <DocsLayout
      query={response}
      toc={
        headings.length === 0 ? null : (
          <nav className="toc" aria-label="On this page">
            <h2 className="toc-title">On this page</h2>
            <ul>
              {headings.map((heading) => (
                <li key={heading.id} className={`toc-depth-${heading.depth ?? 2}`}>
                  <a href={`#${heading.anchor ?? ""}`}>{heading.text}</a>
                </li>
              ))}
            </ul>
          </nav>
        )
      }
    >
      <article className="page">
        <p className="page-section">{page.section?.title}</p>
        <h1 data-testid="title">{page.title}</h1>
        <Prose html={page.html ?? ""} />
      </article>
      <nav className="pager" aria-label="Previous and next">
        {page.previous === null || page.previous === undefined ? (
          <span />
        ) : (
          <Link className="pager-previous" rel="prev" to={`/docs/${page.previous.slug ?? ""}`}>
            <small>Previous</small> {page.previous.title}
          </Link>
        )}
        {page.next === null || page.next === undefined ? null : (
          <Link className="pager-next" rel="next" to={`/docs/${page.next.slug ?? ""}`}>
            <small>Next</small> {page.next.title}
          </Link>
        )}
      </nav>
      {/* Each panel's boundary is keyed by its page: a navigation is a transition, and in one React
          keeps the previous page on screen rather than hide a boundary already showing content,
          so a new page mounts new boundaries, which show their fallbacks. */}
      <section className="panel" aria-labelledby="related-title">
        <h2 id="related-title">Related pages</h2>
        <Suspense
          key={page.id}
          fallback={<p data-testid="related-pending">Loading related pages…</p>}
        >
          <Related page={page} />
        </Suspense>
      </section>
      <section className="panel" aria-labelledby="resolver-title">
        <h2 id="resolver-title">The resolver behind this page</h2>
        <p>
          This page came from <code>Query.page</code>, an Effect resolver over the content index.
          Here is its source, and the schema Gratos generates from it.
        </p>
        <Suspense
          key={page.id}
          fallback={<p data-testid="resolver-pending">Loading the resolver…</p>}
        >
          <Resolver page={page} />
        </Suspense>
      </section>
    </DocsLayout>
  );
}

export default function PageRoute() {
  const loaderData = useLoaderData<QueryData<pageQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <PageView queryRef={queryRef} />;
}
