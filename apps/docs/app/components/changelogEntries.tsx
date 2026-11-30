// The changelog's entries: Query.changelog, newest first, read with usePaginationFragment and
// @stream_connection. Each entry of a page arrives as its own streamed item, and the page info
// comes deferred after them; "Show more" asks for the next `pageSize` entries
// (changelogEntriesPaginationQuery, persisted like every other operation).
import { graphql, usePaginationFragment } from "react-relay";

import { Html } from "./html.tsx";
import type { changelogEntries_query$key } from "../../src/generated/relay/changelogEntries_query.graphql.ts";

/** A release's whole body when nothing changed in it (the changesets' line). */
const NO_CHANGES = "<p>No changes in this release.</p>";

/** How many entries the changelog asks for at first, and on each "Show more". */
export const PAGE_SIZE = 10;

/** The entries, `pageSize` more on each "Show more". */
export function ChangelogEntries({
  query: key,
  pageSize = PAGE_SIZE,
}: {
  readonly query: changelogEntries_query$key;
  readonly pageSize?: number;
}) {
  const { data, hasNext, isLoadingNext, loadNext } = usePaginationFragment(
    graphql`
      fragment changelogEntries_query on Query
      @refetchable(queryName: "changelogEntriesPaginationQuery")
      @argumentDefinitions(first: { type: "Int!" }, after: { type: "String" }) {
        changelog(first: $first, after: $after)
          @stream_connection(key: "changelogEntries_changelog", initial_count: 1) {
          edges {
            node {
              id
              package
              version
              html
            }
          }
        }
      }
    `,
    key,
  );
  const edges = data.changelog?.edges ?? [];
  return (
    <>
      <ol className="changelog">
        {edges.map((edge) =>
          edge?.node === null || edge?.node === undefined ? null : (
            <li key={edge.node.id} className="changelog-entry" data-testid="changelog-entry">
              <h2 id={`${edge.node.package ?? ""}-${edge.node.version ?? ""}`}>
                {edge.node.package} <span className="changelog-version">{edge.node.version}</span>
              </h2>
              {edge.node.html?.trim() === NO_CHANGES ? (
                <p className="changelog-empty">No changes in this release.</p>
              ) : (
                <Html className="prose" html={edge.node.html ?? ""} />
              )}
            </li>
          ),
        )}
      </ol>
      {hasNext ? (
        <button
          type="button"
          className="show-more"
          disabled={isLoadingNext}
          onClick={() => {
            loadNext(pageSize);
          }}
        >
          {isLoadingNext ? "Loading…" : "Show more"}
        </button>
      ) : null}
    </>
  );
}
