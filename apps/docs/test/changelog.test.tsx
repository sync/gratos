// Paging the changelog (docs/plan.html D3, "Done when"): the changelog route's own component
// (app/components/changelogEntries.tsx, usePaginationFragment over @stream_connection) renders in
// a DOM, over a real Relay environment and the app's fetch function, against the served /graphql
// with its persisted documents. With `first: 1` and "Show more" clicked until there is no more,
// every entry is rendered once, in order. The served index's changelog is a fixed fixture (four
// releases of each package) in place of the real one, so a release changes nothing here. The DOM is happy-dom's, set as
// the globals React DOM reads (window and document; Node has its own navigator) and nothing else, so the server
// side of the test keeps Node's own URL, fetch and streams.
import { Window } from "happy-dom";
import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { RelayEnvironmentProvider, useLazyLoadQuery } from "react-relay";
import { Environment, Network, RecordSource, Store } from "relay-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChangelogEntries } from "../app/components/changelogEntries.tsx";
import type { RelayConfig } from "../app/relay/environment.ts";
import { createFetch } from "../app/relay/fetchGraphQL.ts";
import changelogQuery from "../src/generated/relay/changelogQuery.graphql.ts";
import type { changelogQuery as ChangelogQuery } from "../src/generated/relay/changelogQuery.graphql.ts";
import { entryKey, readIndex } from "../src/services/Content.ts";
import type { ChangelogRow, ContentIndex } from "../src/services/Content.ts";
import { serve, until } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const committed = readIndex();

/** What the changesets write for a package a release did not change. */
const NO_CHANGES = "<p>No changes in this release.</p>\n";

/** Four versions of both packages, newest first, as scripts/content.ts orders them. */
const FIXTURES: ReadonlyArray<ChangelogRow> = (
  [
    [
      "0.0.4",
      "<p>Fixture release 0.0.4 of gratos.</p>",
      "<p>Fixture release 0.0.4 of gratos-server.</p>",
    ],
    ["0.0.3", NO_CHANGES, "<p>Only the server changed.</p>"],
    ["0.0.2", "<p>The same for both.</p>", "<p>The same for both.</p>"],
    ["0.0.1", NO_CHANGES, NO_CHANGES],
  ] as const
).flatMap(([version, gratos, server]) => [
  { package: "gratos", version, html: gratos },
  { package: "gratos-server", version, html: server },
]);

/** The entries the page renders, in order: their anchors, `<package>-<version>`. */
const EXPECTED = FIXTURES.map((entry) => `${entry.package}-${entry.version}`);

/** What the page reads, version by version: the notes once when both packages have the same. */
const SHOWN = [
  "0.0.4gratosFixture release 0.0.4 of gratos.gratos-serverFixture release 0.0.4 of gratos-server.",
  "0.0.3gratos-serverOnly the server changed.",
  "0.0.2The same for both.",
  "0.0.1No changes in this release.",
];

// The real changelog is left out: the test pages through the fixture only.
const index: ContentIndex = { ...committed, changelog: FIXTURES };

let served: Served;
let root: Root | undefined;

const dom = new Window({ url: "http://docs.test/changelog" });
const globals = { window: dom, document: dom.document };

beforeAll(async () => {
  Object.assign(globalThis, globals);
  served = await serve({ content: index });
});

afterAll(async () => {
  root?.unmount();
  // Let React's scheduler run what the unmount queued while the globals are still there.
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  await served.close();
  for (const name of Object.keys(globals)) {
    Reflect.deleteProperty(globalThis, name);
  }
  await dom.happyDOM.close();
});

function Changelog() {
  const data = useLazyLoadQuery<ChangelogQuery>(changelogQuery, { first: 1 });
  return <ChangelogEntries query={data} pageSize={1} />;
}

/** The entries on the page: their anchors. */
const rendered = (container: {
  readonly querySelectorAll: (selector: string) => Iterable<{ readonly id: string }>;
}): Array<string> =>
  [...container.querySelectorAll('[data-testid="changelog-release"]')].map(({ id }) => id);

describe("the changelog, paged with usePaginationFragment and first: 1", () => {
  it("renders every entry once, in order", async () => {
    const requests: Array<string> = [];
    const config: RelayConfig = {
      network: Network.create(
        createFetch({
          url: `${served.origin}/graphql`,
          fetch: async (input, init) => {
            requests.push(String(init?.body ?? ""));
            return fetch(input, init);
          },
        }),
      ),
      store: new Store(new RecordSource()),
      deferDeduplicatedFields: true,
    };
    const environment = new Environment(config);
    // The global document is happy-dom's (set in beforeAll), typed as the DOM's.
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    root.render(
      <RelayEnvironmentProvider environment={environment}>
        <Suspense fallback={<p>Loading…</p>}>
          <Changelog />
        </Suspense>
      </RelayEnvironmentProvider>,
    );

    const expected = EXPECTED;
    await until(() => (rendered(container).length === 1 ? true : undefined), {
      message: "the first page never rendered",
    });
    // One more entry per "Show more", until the connection says there is no next page.
    for (let shown = 1; shown < expected.length; shown += 1) {
      // "Show more" is enabled once the previous page has arrived (its deferred page info too).
      const button = await until(
        () =>
          container.querySelector<HTMLButtonElement>("button.show-more:not([disabled])") ??
          undefined,
      );
      button.click();
      await until(() => (rendered(container).length === shown + 1 ? true : undefined), {
        message: `entry ${shown + 1} never rendered`,
      });
    }
    await until(() => (container.querySelector("button.show-more") === null ? true : undefined));
    expect(rendered(container)).toEqual(expected);
    expect(new Set(rendered(container)).size).toBe(expected.length);
    expect(
      [...container.querySelectorAll('[data-testid="changelog-entry"]')].map(
        (version) => version.textContent,
      ),
    ).toEqual(SHOWN);
    // The first query and one pagination query per page after it, each by its persisted id.
    expect(requests).toHaveLength(expected.length);
    expect(
      requests.every((body) => body.includes('"documentId"') && !body.includes('"query"')),
    ).toBe(true);
    expect(index.changelog.map((entry) => entryKey(entry).replace("@", "-"))).toEqual(EXPECTED);
  });
});
