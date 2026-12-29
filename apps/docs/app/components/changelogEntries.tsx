// The changelog's entries: Query.changelog, newest first, read with usePaginationFragment and
// @stream_connection. Each entry of a page arrives as its own streamed item, and the page info
// comes deferred after them; "Show more" asks for the next `pageSize` entries
// (changelogEntriesPaginationQuery, persisted like every other operation).
//
// An entry is one package's release. The two packages share one version, so the page shows a version
// once: its notes once when they are the same for both, else each package's under its name.
import { graphql, usePaginationFragment } from "react-relay";

import { Html } from "./html.tsx";
import type { changelogEntries_query$key } from "../../src/generated/relay/changelogEntries_query.graphql.ts";

/** A release's whole body when nothing changed in it (the changesets' line). */
const NO_CHANGES = "<p>No changes in this release.</p>";

interface Release {
  readonly id: string;
  readonly package: string;
  readonly version: string;
  readonly html: string;
}

/** The releases by version: neighbours that share one go together, in order. */
const byVersion = (releases: ReadonlyArray<Release>): Array<Array<Release>> => {
  const versions: Array<Array<Release>> = [];
  for (const release of releases) {
    const last = versions.at(-1);
    if (last?.[0]?.version === release.version) {
      last.push(release);
    } else {
      versions.push([release]);
    }
  }
  return versions;
};

function Notes({ releases }: { readonly releases: ReadonlyArray<Release> }) {
  const changed = releases.filter(({ html }) => html.trim() !== NO_CHANGES);
  const [first] = changed;
  if (first === undefined) {
    return <p className="changelog-empty">No changes in this release.</p>;
  }
  if (releases.every(({ html }) => html === first.html)) {
    return <Html className="prose" html={first.html} />;
  }
  return changed.map((release) => (
    <section key={release.id}>
      <h3 className="changelog-package">{release.package}</h3>
      <Html className="prose" html={release.html} />
    </section>
  ));
}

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
  const releases = (data.changelog?.edges ?? []).flatMap((edge) =>
    edge?.node === null || edge?.node === undefined
      ? []
      : [
          {
            id: edge.node.id,
            package: edge.node.package ?? "",
            version: edge.node.version ?? "",
            html: edge.node.html ?? "",
          },
        ],
  );
  return (
    <>
      <ol className="changelog">
        {byVersion(releases).map((version) => (
          <li key={version[0]?.id} className="changelog-entry" data-testid="changelog-entry">
            <h2>
              {/* Each package's release keeps its own address (#gratos-server-0.13.0). */}
              {version.map((release) => (
                <span
                  key={release.id}
                  id={`${release.package}-${release.version}`}
                  data-testid="changelog-release"
                />
              ))}
              {version[0]?.version}
            </h2>
            <Notes releases={version} />
          </li>
        ))}
      </ol>
      {hasNext ? (
        <button
          type="button"
          className="button show-more"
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
