// One documentation page, following the SSR contract (app/relay/preloaded.ts): the server
// loader preloads its query in process, the clientLoader loads it over /graphql. The reading
// time is deferred, the sections are streamed, and each section's detail is deferred inside the
// stream. The deferred fields are read with @catch: when a deferred fragment fails, the converter
// (app/relay/convertV02.ts) gives Relay its errors as field errors, and the component shows the
// failure instead of an empty value.
import { Suspense } from "react";
import { graphql, loadQuery, useFragment, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { page_readingTime$key } from "../../src/generated/relay/page_readingTime.graphql.ts";
import type { page_sectionDetail$key } from "../../src/generated/relay/page_sectionDetail.graphql.ts";
import type { pageQuery } from "../../src/generated/relay/pageQuery.graphql.ts";
import { clientEnvironment } from "../relay/environment.ts";
import { preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query pageQuery($slug: String!) {
    page(slug: $slug) {
      id
      title
      body
      ...page_readingTime @defer
      sections @stream(initialCount: 0) {
        heading
        text
        ...page_sectionDetail @defer
      }
    }
  }
`;

export const loader = ({ request, params, context }: LoaderFunctionArgs) =>
  preload<pageQuery>(context, request, query, { slug: params["slug"] ?? "" });

export const clientLoader = ({ params }: ClientLoaderFunctionArgs): QueryData<pageQuery> => ({
  ref: loadQuery<pageQuery>(
    clientEnvironment(),
    query,
    { slug: params["slug"] ?? "" },
    { fetchPolicy: "network-only" },
  ),
});

function ReadingTime({ page }: { readonly page: page_readingTime$key }) {
  const data = useFragment(
    graphql`
      fragment page_readingTime on Page {
        readingTime @catch(to: RESULT)
      }
    `,
    page,
  );
  if (!data.readingTime.ok) {
    return <span data-testid="reading-time-failed">Reading time unavailable</span>;
  }
  return <span data-testid="reading-time">{data.readingTime.value}</span>;
}

function SectionDetail({ section }: { readonly section: page_sectionDetail$key }) {
  const data = useFragment(
    graphql`
      fragment page_sectionDetail on Section {
        detail @catch(to: RESULT)
      }
    `,
    section,
  );
  if (!data.detail.ok) {
    return <small data-testid="section-detail-failed">Detail unavailable</small>;
  }
  return <small data-testid="section-detail">{data.detail.value}</small>;
}

function PageView({ queryRef }: { readonly queryRef: PreloadedQuery<pageQuery> }) {
  const { page } = usePreloadedQuery<pageQuery>(query, queryRef);
  if (page === null || page === undefined) {
    return <p>No such page.</p>;
  }
  return (
    <article>
      <h1 data-testid="title">{page.title}</h1>
      <p>
        <Suspense fallback={<span data-testid="reading-time-pending">…</span>}>
          <ReadingTime page={page} />
        </Suspense>
      </p>
      <p>{page.body}</p>
      <ol>
        {(page.sections ?? []).map((section) => (
          <li key={section.heading} data-testid="section">
            <strong>{section.heading}</strong>: {section.text}{" "}
            <Suspense fallback={<small data-testid="section-detail-pending">…</small>}>
              <SectionDetail section={section} />
            </Suspense>
          </li>
        ))}
      </ol>
    </article>
  );
}

export default function PageRoute() {
  const data = useLoaderData<QueryData<pageQuery>>();
  const queryRef = usePreloaded(query, data);
  return (
    <main>
      <Suspense fallback={<p data-testid="page-pending">Loading…</p>}>
        <PageView queryRef={queryRef} />
      </Suspense>
    </main>
  );
}
