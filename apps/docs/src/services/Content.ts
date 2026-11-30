// The site's content (docs/plan.html D3): the typed index that scripts/content.ts builds from
// content/ (the pages, rendered and highlighted at build time, their headings, the navigation,
// the code samples) and from both packages' CHANGELOG.md, committed as
// src/generated/content.json. The host decodes it once at startup; the resolvers read it only
// through this service, so a test builds the layer from an index of its own (fixture changelog
// entries, say) with Content.layerFrom.
import { readFileSync } from "node:fs";

import { Context, Effect, Layer, Schema } from "effect";

/** A heading of a page (h2 or h3), with the anchor its HTML element has as its id. */
export const HeadingRow = Schema.Struct({
  depth: Schema.Number,
  text: Schema.String,
  anchor: Schema.String,
});
export type HeadingRow = typeof HeadingRow.Type;

/** A page of content/: its HTML, its headings, and where it sits in the navigation. */
export const PageRow = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  description: Schema.String,
  /** The slug of its navigation section. */
  section: Schema.String,
  html: Schema.String,
  headings: Schema.Array(HeadingRow),
  /** The ids of the code samples it shows, in order. */
  samples: Schema.Array(Schema.String),
  /** The other pages, most related first. */
  related: Schema.Array(Schema.String),
  previous: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Schema.String),
});
export type PageRow = typeof PageRow.Type;

/** A group of the sidebar, and its pages in order. */
export const SectionRow = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  pages: Schema.Array(Schema.String),
});
export type SectionRow = typeof SectionRow.Type;

/**
 * A code sample: TypeScript (a file of the repo) and the GraphQL schema the gratos CLI generates
 * from it, each as text and as highlighted HTML.
 */
export const SampleRow = Schema.Struct({
  id: Schema.String,
  /** The TypeScript file, from the repo root. */
  file: Schema.String,
  typescript: Schema.String,
  typescriptHtml: Schema.String,
  /** The generated schema file, from the repo root. */
  sdlFile: Schema.String,
  sdl: Schema.String,
  sdlHtml: Schema.String,
});
export type SampleRow = typeof SampleRow.Type;

/** One release of one package, from its CHANGELOG.md. */
export const ChangelogRow = Schema.Struct({
  package: Schema.String,
  version: Schema.String,
  html: Schema.String,
});
export type ChangelogRow = typeof ChangelogRow.Type;

export const ContentIndex = Schema.Struct({
  pages: Schema.Array(PageRow),
  sections: Schema.Array(SectionRow),
  samples: Schema.Array(SampleRow),
  /** Newest first. */
  changelog: Schema.Array(ChangelogRow),
  /** The id of the sample that shows the resolver behind every page (Query.page). */
  resolver: Schema.String,
});
export type ContentIndex = typeof ContentIndex.Type;

/** The key of a changelog entry: `<package>@<version>`. */
export const entryKey = (entry: ChangelogRow): string => `${entry.package}@${entry.version}`;

const decodeIndex = Schema.decodeUnknownSync(Schema.fromJsonString(ContentIndex));

const indexFile = new URL("../generated/content.json", import.meta.url);

/** The committed index, decoded. */
export const readIndex = (): ContentIndex => decodeIndex(readFileSync(indexFile, "utf8"));

const byKey = <A>(rows: ReadonlyArray<A>, key: (row: A) => string): ReadonlyMap<string, A> =>
  new Map(rows.map((row) => [key(row), row]));

export class Content extends Context.Service<
  Content,
  {
    readonly page: (slug: string) => Effect.Effect<PageRow | undefined>;
    /** Every page, in navigation order. */
    readonly pages: () => Effect.Effect<ReadonlyArray<PageRow>>;
    readonly section: (slug: string) => Effect.Effect<SectionRow | undefined>;
    /** The navigation's sections, in order. */
    readonly sections: () => Effect.Effect<ReadonlyArray<SectionRow>>;
    readonly sample: (id: string) => Effect.Effect<SampleRow | undefined>;
    /** The id of the sample of the resolver behind every page. */
    readonly resolver: () => Effect.Effect<string>;
    /** Every changelog entry, newest first. */
    readonly changelog: () => Effect.Effect<ReadonlyArray<ChangelogRow>>;
    readonly entry: (key: string) => Effect.Effect<ChangelogRow | undefined>;
  }
>()("docs/services/Content") {
  /** The service over `index`. */
  static readonly layerFrom = (index: ContentIndex) => {
    const pages = byKey(index.pages, (page) => page.slug);
    const sections = byKey(index.sections, (section) => section.slug);
    const samples = byKey(index.samples, (sample) => sample.id);
    const entries = byKey(index.changelog, entryKey);
    return Layer.succeed(Content)({
      page: (slug) => Effect.succeed(pages.get(slug)),
      pages: () => Effect.succeed(index.pages),
      section: (slug) => Effect.succeed(sections.get(slug)),
      sections: () => Effect.succeed(index.sections),
      sample: (id) => Effect.succeed(samples.get(id)),
      resolver: () => Effect.succeed(index.resolver),
      changelog: () => Effect.succeed(index.changelog),
      entry: (key) => Effect.succeed(entries.get(key)),
    });
  };

  /** The service over the committed index (src/generated/content.json), read once. */
  static readonly layer = Layer.unwrap(Effect.sync(() => Content.layerFrom(readIndex())));
}
