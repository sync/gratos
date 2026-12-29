// The home page, following the SSR contract (app/relay/preloaded.ts): what Gratos does, shown by a
// sample (types and functions marked with docblock tags, and the schema the CLI writes from them),
// then every page of the docs, by the sidebar's sections.
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { graphql, usePreloadedQuery } from "react-relay";
import type { PreloadedQuery } from "react-relay";
import { Link, useLoaderData } from "react-router";
import type { ClientLoaderFunctionArgs, LoaderFunctionArgs } from "react-router";

import type { homeQuery, homeQuery$data } from "../../src/generated/relay/homeQuery.graphql.ts";
import { Html } from "../components/html.tsx";
import { clientEnvironment } from "../relay/environment.ts";
import { loadInitial, preload, usePreloaded } from "../relay/preloaded.ts";
import type { QueryData } from "../relay/preloaded.ts";

const query = graphql`
  query homeQuery {
    navigation {
      id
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

/** The sample shown, of Getting started's: the shorter one (content/samples/). */
const SAMPLE = "/first-type-functions/";

/** A section longer than this shows its first ROWS - 1 pages, then "Show more". */
const ROWS = 6;

const nameOf = (file: string | null | undefined): string => file?.split("/").at(-1) ?? "";

function Pane({ file, html }: { readonly file: string; readonly html: string }) {
  return (
    <div className="home-pane">
      <p className="code-file">{file}</p>
      <Html html={html} />
    </div>
  );
}

/** A section of the docs: its title, which opens its first page, then its pages. */
function Section({
  section,
}: {
  readonly section: NonNullable<homeQuery$data["navigation"]>[number];
}) {
  const titleId = useId();
  const list = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState(false);
  const pages = (section.pages?.edges ?? []).flatMap((edge) =>
    edge.node === null || edge.node === undefined ? [] : [edge.node],
  );
  // A first page with the section's own title is the title's link.
  const listed = pages[0]?.title === section.title ? pages.slice(1) : pages;
  const shown = all || listed.length <= ROWS ? listed.length : ROWS - 1;
  return (
    <nav aria-labelledby={titleId}>
      <h2 id={titleId}>
        <Link to={`/docs/${pages[0]?.slug ?? ""}`}>{section.title}</Link>
      </h2>
      <ul ref={list}>
        {listed.map((page, index) => (
          <li key={page.id} hidden={index >= shown}>
            <Link to={`/docs/${page.slug ?? ""}`}>{page.title}</Link>
          </li>
        ))}
      </ul>
      {shown === listed.length ? null : (
        <button
          type="button"
          onClick={() => {
            flushSync(() => {
              setAll(true);
            });
            // The button is gone: the focus goes to the first page it showed.
            list.current?.children[shown]?.querySelector("a")?.focus();
          }}
        >
          Show more<span className="visually-hidden"> in {section.title}</span>
        </button>
      )}
    </nav>
  );
}

function HomeView({ queryRef }: { readonly queryRef: PreloadedQuery<homeQuery> }) {
  const { navigation, page } = usePreloadedQuery<homeQuery>(query, queryRef);
  const sample = page?.samples?.find(({ file }) => file?.includes(SAMPLE));
  return (
    <main className="home" id="content" tabIndex={-1}>
      <title>Gratos: generate a GraphQL schema from TypeScript</title>
      <h1>Generate a GraphQL schema from TypeScript</h1>
      <div className="home-start">
        <p>
          Add docblock tags to your types and functions. The <code>gratos</code> command writes the
          schema from them.
        </p>
        <Link to="/docs/getting-started" className="button button-primary">
          Get started
        </Link>
      </div>
      {sample === undefined ? null : (
        <div className="home-sample">
          <Pane file={nameOf(sample.file)} html={sample.typescriptHtml ?? ""} />
          <Pane file={nameOf(sample.sdlFile)} html={sample.sdlHtml ?? ""} />
        </div>
      )}
      <div className="home-index">
        {(navigation ?? []).map((section) => (
          <Section key={section.id} section={section} />
        ))}
      </div>
    </main>
  );
}

export default function Home() {
  const loaderData = useLoaderData<QueryData<homeQuery>>();
  const queryRef = usePreloaded(query, loaderData);
  return <HomeView queryRef={queryRef} />;
}
