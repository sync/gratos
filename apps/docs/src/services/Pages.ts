// The site's pages. D0 has two, hard-coded; D3 replaces them with the content index built from
// apps/docs/content/. The delays make the slow fields slow enough to see @defer and @stream at
// work; a test builds the layer with shorter ones.
import { Context, Effect, Layer } from "effect";

export interface SectionRow {
  readonly heading: string;
  readonly text: string;
}

export interface PageRow {
  readonly slug: string;
  readonly title: string;
  readonly body: string;
  readonly sections: ReadonlyArray<SectionRow>;
}

export interface Delays {
  /** How long Page.readingTime takes by default. */
  readonly slowMs: number;
  /** Section i's text arrives (i + 1) steps after the list. */
  readonly stepMs: number;
  /** Section i's detail takes (i + 1) of these. */
  readonly detailMs: number;
}

const PAGES: ReadonlyArray<PageRow> = [
  {
    slug: "getting-started",
    title: "Getting started",
    body: "Gratos compiles docblock-annotated TypeScript into a GraphQL schema.",
    sections: [
      { heading: "Install", text: "Add gratos and gratos-server to your app." },
      { heading: "Annotate", text: "Mark a class with @gqlType and its fields with @gqlField." },
      { heading: "Serve", text: "Wrap the schema with effectSchema and serve it." },
    ],
  },
  {
    slug: "relay",
    title: "Relay",
    body: "Relay reads a Gratos schema, with @defer and @stream over gratos-server.",
    sections: [
      { heading: "Node", text: "Every record has a global id, refetched through node(id:)." },
      { heading: "Defer", text: "Slow fields arrive after the first payload." },
    ],
  },
];

export class Pages extends Context.Service<
  Pages,
  {
    readonly all: Effect.Effect<ReadonlyArray<PageRow>>;
    readonly bySlug: (slug: string) => Effect.Effect<PageRow | undefined>;
    readonly delays: Delays;
  }
>()("docs/services/Pages") {
  static readonly layerWith = (delays: Delays) =>
    Layer.succeed(Pages)({
      all: Effect.succeed(PAGES),
      bySlug: (slug) => Effect.succeed(PAGES.find((page) => page.slug === slug)),
      delays,
    });

  static readonly layer = Pages.layerWith({ slowMs: 600, stepMs: 300, detailMs: 200 });
}
