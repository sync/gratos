// The changelog: every release of both packages, newest first, following the SSR contract
// (app/relay/preloaded.ts). Its entries (app/components/changelogEntries.tsx) are a connection
// read with @stream_connection, so on client navigation each entry renders as it arrives.
import { graphql, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { changelogQuery } from "../../src/generated/relay/changelogQuery.graphql.ts";
import { ChangelogEntries, PAGE_SIZE } from "../components/changelogEntries.tsx";
import { DocsLayout } from "../components/docsLayout.tsx";
import { clientEnvironment } from "../relay/environment.ts";
import { loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query changelogQuery($first: Int!) {
    ...changelogEntries_query @arguments(first: $first)
    ...sidebar_navigation
  }
`;

export const loader = ({ request, context }: LoaderFunctionArgs) =>
  preload<changelogQuery>(context, request, query, { first: PAGE_SIZE });

export const clientLoader = ({
  request,
}: ClientLoaderFunctionArgs): Promise<QueryData<changelogQuery>> =>
  loadInitial<changelogQuery>(clientEnvironment(), query, { first: PAGE_SIZE }, request.signal);

function ChangelogView({ queryRef }: { readonly queryRef: PreloadedQuery<changelogQuery> }) {
  const response = usePreloadedQuery<changelogQuery>(query, queryRef);
  return (
    <DocsLayout query={response}>
      <title>Changelog · Gratos</title>
      <article className="page">
        <header className="page-header">
          <p className="eyebrow page-section">Releases</p>
          <h1 data-testid="title">Changelog</h1>
        </header>
        <div className="prose changelog-intro">
          <p>
            Every release of <code>gratos</code> and <code>gratos-server</code>, newest first. The
            two packages share one version, and each release lists what changed in each.
          </p>
        </div>
        <ChangelogEntries query={response} />
      </article>
    </DocsLayout>
  );
}

export default function ChangelogRoute() {
  const loaderData = useLoaderData<QueryData<changelogQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <ChangelogView queryRef={queryRef} />;
}
