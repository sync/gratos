// A page of the documentation, following the SSR contract (app/relay/preloaded.ts): the server
// loader preloads its query in process, the clientLoader loads it over /graphql. The page's body
// is HTML from the content index, highlighted at build time. The related-pages panel is deferred,
// so on client navigation the page renders first and the panel arrives after it.
//
// Above the body: the page's section (unless it is the title), its title, "Copy page as Markdown"
// (the page's source, served at /docs/<slug>.md), "Edit on GitHub", and, below the wide breakpoint,
// "On this page". Below it: the previous and next pages, as cards with their descriptions' first
// sentences, as Related pages shows its pages (cardDescription).
import { Suspense } from "react";
import { graphql, useFragment, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { data, Link, useLoaderData, useParams } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { page_related$key } from "../../src/generated/relay/page_related.graphql.ts";
import type { pageQuery } from "../../src/generated/relay/pageQuery.graphql.ts";
import { DocsLayout } from "../components/docsLayout.tsx";
import { copyLater, Prose } from "../components/html.tsx";
import { Toc, TocDetails } from "../components/toc.tsx";
import { clientEnvironment } from "../relay/environment.ts";
import { failed, found, loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";
import { cardDescription, editHref, markdownHref } from "../site.ts";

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
        description
      }
      next {
        slug
        title
        description
      }
      ...page_related @defer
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

/** A page action's icon: 16 by 16, drawn with the current colour. */
function ActionIcon({ d }: { readonly d: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

const COPY_ICON = "M7.75 7.75h8.5v8.5h-8.5ZM12.25 7.75v-4h-8.5v8.5h4";
const EDIT_ICON = "M13.5 3.75 16.25 6.5 7.5 15.25 4 16l.75-3.5ZM11.75 5.5l2.75 2.75";
const COPY_PAGE = "Copy page as Markdown";

/**
 * "Copy page as Markdown" (its clipboard write starts within the click: copyLater) and "Edit on
 * GitHub". A failed fetch copies nothing, and says so.
 */
function PageActions({ slug }: { readonly slug: string }) {
  return (
    <div className="page-actions">
      <button
        type="button"
        className="page-action"
        onClick={(event) => {
          const markdown = fetch(markdownHref(slug)).then(async (response) =>
            response.ok ? response.text() : Promise.reject(new Error(String(response.status))),
          );
          void copyLater(markdown, event.currentTarget, COPY_PAGE);
        }}
      >
        <ActionIcon d={COPY_ICON} />
        <span data-label="">{COPY_PAGE}</span>
      </button>
      <a className="page-action" href={editHref(slug)}>
        <ActionIcon d={EDIT_ICON} />
        Edit on GitHub
      </a>
    </div>
  );
}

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
      {edges.map((edge) => {
        if (edge.node === null || edge.node === undefined) {
          return null;
        }
        const description = cardDescription(edge.node.description);
        return (
          <li key={edge.node.id}>
            <Link to={`/docs/${edge.node.slug ?? ""}`}>{edge.node.title}</Link>
            {description === undefined ? null : <p>{description}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function PageView({ queryRef }: { readonly queryRef: PreloadedQuery<pageQuery> }) {
  const response = usePreloadedQuery<pageQuery>(query, queryRef);
  const slug = useParams()["slug"] ?? "";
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
  const headings = (page.headings ?? []).map((heading) => ({
    id: heading.id,
    depth: heading.depth ?? 2,
    text: heading.text ?? "",
    anchor: heading.anchor ?? "",
  }));
  return (
    <DocsLayout query={response} toc={headings.length === 0 ? null : <Toc headings={headings} />}>
      <title>{`${page.title ?? ""} · Gratos`}</title>
      <article className="page">
        <header className="page-header">
          {page.section?.title === page.title ? null : (
            <p className="eyebrow page-section">{page.section?.title}</p>
          )}
          <h1 data-testid="title">{page.title}</h1>
          <PageActions slug={slug} />
          {headings.length === 0 ? null : <TocDetails headings={headings} />}
        </header>
        <Prose html={page.html ?? ""} />
      </article>
      <nav className="pager" aria-label="Previous and next">
        {page.previous === null || page.previous === undefined ? null : (
          <Link
            className="pager-card pager-previous"
            rel="prev"
            to={`/docs/${page.previous.slug ?? ""}`}
          >
            <span className="pager-label">Previous</span>
            <span className="pager-title">{page.previous.title}</span>
            <PagerDescription text={page.previous.description} />
          </Link>
        )}
        {page.next === null || page.next === undefined ? null : (
          <Link className="pager-card pager-next" rel="next" to={`/docs/${page.next.slug ?? ""}`}>
            <span className="pager-label">Next</span>
            <span className="pager-title">{page.next.title}</span>
            <PagerDescription text={page.next.description} />
          </Link>
        )}
      </nav>
      {/* The panel's boundary is keyed by its page: a navigation is a transition, and in one React
          keeps the previous page on screen rather than hide a boundary already showing content,
          so a new page mounts a new boundary, which shows its fallback. */}
      <section className="panel" aria-labelledby="related-title">
        <h2 id="related-title" className="panel-title">
          Related pages
        </h2>
        <Suspense
          key={page.id}
          fallback={
            <p className="panel-pending" data-testid="related-pending">
              Loading related pages…
            </p>
          }
        >
          <Related page={page} />
        </Suspense>
      </section>
    </DocsLayout>
  );
}

/** A pager card's description, when the target page has one that reads whole on a card. */
function PagerDescription({ text }: { readonly text: string | null | undefined }) {
  const description = cardDescription(text);
  return description === undefined ? null : (
    <span className="pager-description">{description}</span>
  );
}

export default function PageRoute() {
  const loaderData = useLoaderData<QueryData<pageQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <PageView queryRef={queryRef} />;
}
