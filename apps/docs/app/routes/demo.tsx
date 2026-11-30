// The incremental-delivery demo (D0's page, now at /demo/:slug), following the SSR contract
// (app/relay/preloaded.ts): the server loader preloads its query in process, the clientLoader
// loads it over /graphql. The reading time is deferred, the sections are streamed, and each
// section's detail is deferred inside the stream. The deferred fields are read with @catch: when
// a deferred fragment fails, the converter (app/relay/convertV02.ts) gives Relay its errors as
// field errors, and the component shows the failure instead of an empty value.
import { Suspense } from "react";
import { graphql, useFragment, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { demo_readingTime$key } from "../../src/generated/relay/demo_readingTime.graphql.ts";
import type { demo_sectionDetail$key } from "../../src/generated/relay/demo_sectionDetail.graphql.ts";
import type { demoQuery } from "../../src/generated/relay/demoQuery.graphql.ts";
import { clientEnvironment } from "../relay/environment.ts";
import { loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query demoQuery($slug: String!) {
    demoPage(slug: $slug) {
      id
      title
      body
      ...demo_readingTime @defer
      sections @stream(initialCount: 0) {
        heading
        text
        ...demo_sectionDetail @defer
      }
    }
  }
`;

export const loader = ({ request, params, context }: LoaderFunctionArgs) =>
  preload<demoQuery>(context, request, query, { slug: params["slug"] ?? "" });

export const clientLoader = ({
  request,
  params,
}: ClientLoaderFunctionArgs): Promise<QueryData<demoQuery>> =>
  loadInitial<demoQuery>(
    clientEnvironment(),
    query,
    { slug: params["slug"] ?? "" },
    request.signal,
  );

function ReadingTime({ page }: { readonly page: demo_readingTime$key }) {
  const data = useFragment(
    graphql`
      fragment demo_readingTime on DemoPage {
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

function SectionDetail({ section }: { readonly section: demo_sectionDetail$key }) {
  const data = useFragment(
    graphql`
      fragment demo_sectionDetail on DemoSection {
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

function PageView({ queryRef }: { readonly queryRef: PreloadedQuery<demoQuery> }) {
  const { demoPage: page } = usePreloadedQuery<demoQuery>(query, queryRef);
  if (page === null || page === undefined) {
    return <p>No such page.</p>;
  }
  return (
    <article>
      <h1 data-testid="title">{page.title}</h1>
      {/* The deferred boundaries are keyed by their page (as in app/routes/page.tsx): a new page
          mounts new ones, so a navigation shows their fallbacks instead of holding the old page. */}
      <p>
        <Suspense key={page.id} fallback={<span data-testid="reading-time-pending">…</span>}>
          <ReadingTime page={page} />
        </Suspense>
      </p>
      <p>{page.body}</p>
      <ol>
        {(page.sections ?? []).map((section, index) => (
          <li
            key={`${page.id}:${section.heading}`}
            id={`section-${index + 1}`}
            data-testid="section"
          >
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

export default function DemoRoute() {
  const data = useLoaderData<QueryData<demoQuery>>();
  const queryRef = usePreloaded(query, data);
  return (
    <main className="plain-page" id="content" tabIndex={-1}>
      <title>Demo · Gratos</title>
      <p className="eyebrow">Demo: @defer and @stream</p>
      <PageView queryRef={queryRef} />
      <p className="plain-note">
        Slow on purpose: the reading time is deferred, each section is streamed, and each
        section&apos;s detail is deferred inside the stream, so a client navigation shows every part
        arrive on its own.
      </p>
    </main>
  );
}
