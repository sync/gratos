// The home page, following the SSR contract (app/relay/preloaded.ts): what Gratos is, shown by its
// first sample (a class and a function, marked with docblock tags, and the schema the CLI writes
// from them); its four parts, each with its pages; the reference sections; and the latest release.
import { graphql, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import type { ReactNode } from "react";
import { Link, useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { homeQuery, homeQuery$data } from "../../src/generated/relay/homeQuery.graphql.ts";
import { Html } from "../components/html.tsx";
import { clientEnvironment } from "../relay/environment.ts";
import { loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";
import { GITHUB } from "../site.ts";

const query = graphql`
  query homeQuery {
    navigation {
      id
      slug
      title
      pages(first: 50) {
        edges {
          node {
            id
            slug
            title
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
    page(slug: "getting-started") {
      samples {
        id
        file
        sdlFile
        typescriptHtml
        sdlHtml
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

type Section = NonNullable<homeQuery$data["navigation"]>[number];

/** The four parts of Gratos, each a section of the navigation, said in a sentence. */
const PARTS: ReadonlyArray<{
  readonly section: string;
  readonly title: string;
  readonly text: ReactNode;
}> = [
  {
    section: "getting-started",
    title: "The compiler",
    text: (
      <>
        Grats on TypeScript 7&apos;s compiler API. Mark classes, types and functions with docblock
        tags, and <code>gratos</code> writes the schema, or checks it in CI.
      </>
    ),
  },
  {
    section: "effect",
    title: "Effect resolvers",
    text: (
      <>
        A resolver may return <code>Effect.Effect&lt;A, E, R&gt;</code>, a field of type{" "}
        <code>A</code>, or a <code>Stream</code> for a subscription. Your errors and services stay
        typed.
      </>
    ),
  },
  {
    section: "server",
    title: "The server",
    text: (
      <>
        <code>gratos-server</code>: GraphQL over HTTP from a Web <code>Request</code>, with{" "}
        <code>@defer</code>, <code>@stream</code>, subscriptions over SSE, trusted documents and an
        Effect layer.
      </>
    ),
  },
  {
    section: "relay",
    title: "Relay",
    text: (
      <>
        A <code>Node</code> interface, connections and refetchable records, written in Gratos. This
        site is the proof: a React Router app on Relay.
      </>
    ),
  },
];

const PART_SLUGS = new Set(PARTS.map((part) => part.section));

const pagesOf = (section: Section | undefined) =>
  (section?.pages?.edges ?? []).flatMap((edge) =>
    edge.node === null || edge.node === undefined ? [] : [edge.node],
  );

/** `file`'s path from the folder of `beside` (a sample's schema from its TypeScript's). */
const fromFolder = (beside: string, file: string): string => {
  const folder = beside.slice(0, beside.lastIndexOf("/") + 1);
  return file.startsWith(folder) ? file.slice(folder.length) : file;
};

function Derivation({
  sample,
}: {
  readonly sample: NonNullable<NonNullable<homeQuery$data["page"]>["samples"]>[number];
}) {
  return (
    <figure className="derivation" aria-label="A Gratos model and the schema it generates">
      <div className="derivation-pane">
        <figcaption className="derivation-caption">
          <span className="derivation-kind">TypeScript</span>
          <span className="code-file">{sample.file?.split("/").at(-1)}</span>
        </figcaption>
        <Html className="derivation-code" html={sample.typescriptHtml ?? ""} />
      </div>
      <div className="derivation-arrow" aria-hidden="true">
        <span>gratos</span>
        <svg
          viewBox="0 0 40 16"
          width="40"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 8h34M30 2.5 36 8l-6 5.5" />
        </svg>
      </div>
      <div className="derivation-pane">
        <div className="derivation-caption">
          <span className="derivation-kind">Generated SDL</span>
          <span className="code-file">{fromFolder(sample.file ?? "", sample.sdlFile ?? "")}</span>
        </div>
        <Html className="derivation-code" html={sample.sdlHtml ?? ""} />
      </div>
    </figure>
  );
}

function HomeView({ queryRef }: { readonly queryRef: PreloadedQuery<homeQuery> }) {
  const { navigation, changelog, page } = usePreloadedQuery<homeQuery>(query, queryRef);
  const latest = changelog?.edges?.[0]?.node;
  const sample = page?.samples?.[0];
  const sections = navigation ?? [];
  const bySlug = new Map(sections.map((section) => [section.slug, section]));
  const reference = sections.filter((section) => !PART_SLUGS.has(section.slug ?? ""));
  return (
    <main className="home" id="content" tabIndex={-1}>
      <title>Gratos: a GraphQL schema from your TypeScript</title>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-text">
          <div className="hero-title">
            <p className="eyebrow">Grats, for TypeScript 7 and Effect</p>
            <h1 id="hero-title">
              Your <mark className="hero-mark">docblocks</mark> are the schema.
            </h1>
          </div>
          <div className="hero-about">
            <p className="hero-lede">
              Gratos builds a GraphQL schema from the TypeScript you already write: mark classes,
              types and functions with docblock tags, and the <code>gratos</code> CLI writes the
              schema.
              <span className="hero-lede-more">
                {" "}
                Resolvers may return an <code>Effect</code>, and <code>gratos-server</code> serves
                it with <code>@defer</code>, <code>@stream</code> and subscriptions.
              </span>
            </p>
            <div className="hero-actions">
              <Link to="/docs/getting-started" className="button button-primary">
                Get started
              </Link>
              <Link to="/docs/differences" className="button">
                Coming from Grats
              </Link>
            </div>
          </div>
        </div>
        {sample === undefined ? null : <Derivation sample={sample} />}
      </section>

      <section className="parts" aria-labelledby="parts-title">
        <h2 id="parts-title" className="home-heading">
          Four parts, one schema
        </h2>
        <div className="parts-grid">
          {PARTS.map((part) => {
            const pages = pagesOf(bySlug.get(part.section));
            const first = pages[0];
            return (
              <article key={part.section} className="part">
                <h3>
                  <Link to={`/docs/${first?.slug ?? ""}`}>{part.title}</Link>
                </h3>
                <p>{part.text}</p>
                <ul className="part-pages">
                  {pages.map((entry) => (
                    <li key={entry.id}>
                      <Link to={`/docs/${entry.slug ?? ""}`}>{entry.title}</Link>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </section>

      <section className="site-proof" aria-labelledby="proof-title">
        <h2 id="proof-title" className="home-heading">
          This site is a Gratos server
        </h2>
        <p>
          Every page you read came from a Gratos schema, through Relay: rendered on the server with
          its query run in process, hydrated with no request, with <code>@defer</code> for related
          pages and <code>@stream</code> for the changelog. See it arrive part by part on the{" "}
          <Link to="/demo/getting-started">demo</Link>, or watch a subscription{" "}
          <Link to="/live">live</Link>.
        </p>
      </section>

      <section className="reference" aria-labelledby="reference-title">
        <h2 id="reference-title" className="home-heading">
          Reference
        </h2>
        <div className="reference-grid">
          {reference.map((section) => (
            <nav key={section.id} aria-label={section.title ?? undefined}>
              <h3>{section.title}</h3>
              <ul>
                {pagesOf(section).map((entry) => (
                  <li key={entry.id}>
                    <Link to={`/docs/${entry.slug ?? ""}`}>{entry.title}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
      </section>

      <p className="home-release">
        {latest === null || latest === undefined ? null : (
          <>
            <Link to="/changelog">Latest release: {latest.version}</Link> ·{" "}
          </>
        )}
        <a href={GITHUB}>Source on GitHub</a>
      </p>
    </main>
  );
}

export default function Home() {
  const loaderData = useLoaderData<QueryData<homeQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <HomeView queryRef={queryRef} />;
}
