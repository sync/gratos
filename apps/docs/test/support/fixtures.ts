// The converter's fixture types, for the tests only: the docs schema extended with FixturePage
// and FixtureSection (test/support/fixtures.graphql), whose resolvers are slow on purpose, so a
// query that defers or streams them gets each part on its own. They were D0's demo page; the app
// no longer serves them, and the recorded payloads (test/fixtures/, test/support/record.ts) and the
// Relay tests that read them run on this schema, over the same server and plugins as the app's.
// Their operations are the test-only Relay project's (test/relay/, never persisted): persisted()
// gives one an id the test server trusts (fixtureDocuments()).
import { readFileSync } from "node:fs";

import { Effect, Predicate } from "effect";
import { extendSchema, isObjectType, parse } from "graphql";
import type { GraphQLFieldResolver, GraphQLSchema } from "graphql";
import type { ConcreteRequest } from "relay-runtime";

import { getSchema } from "../../src/generated/schema.ts";
import { persistedDocuments } from "../../src/host/persisted.ts";
import { fromGlobalId, toGlobalId } from "../../src/schema/Node.ts";

/** The fixture types' SDL, which scripts/relay-schema.ts also reads. */
export const FIXTURE_SDL = readFileSync(new URL("fixtures.graphql", import.meta.url), "utf8");

export interface Delays {
  /** How long FixturePage.readingTime takes by default. */
  readonly slowMs: number;
  /** Section i's text arrives (i + 1) steps after the list. */
  readonly stepMs: number;
  /** Section i's detail takes (i + 1) of these. */
  readonly detailMs: number;
}

/** Delays short enough for a test, far enough apart that each part arrives on its own. */
export const TEST_DELAYS: Delays = { slowMs: 150, stepMs: 120, detailMs: 50 };

interface SectionRow {
  readonly heading: string;
  readonly text: string;
}

interface PageRow {
  readonly slug: string;
  readonly title: string;
  readonly body: string;
  readonly sections: ReadonlyArray<SectionRow>;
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

class FixtureSection {
  readonly __typename = "FixtureSection";
  readonly heading: string;
  readonly row: SectionRow;
  readonly index: number;
  readonly slug: string;
  readonly delays: Delays;

  constructor(slug: string, row: SectionRow, index: number, delays: Delays) {
    this.slug = slug;
    this.heading = row.heading;
    this.row = row;
    this.index = index;
    this.delays = delays;
  }

  /** The section's text, (index + 1) steps after the list. */
  text(): Effect.Effect<string> {
    return Effect.sleep(this.delays.stepMs * (this.index + 1)).pipe(Effect.as(this.row.text));
  }

  /** Where the section lives, after (index + 1) detail steps. */
  detail(): Effect.Effect<string> {
    return Effect.sleep(this.delays.detailMs * (this.index + 1)).pipe(
      Effect.as(`/fixture/${this.slug}#section-${this.index + 1}`),
    );
  }
}

class FixturePage {
  readonly __typename = "FixturePage";
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly body: string;
  readonly row: PageRow;
  readonly delays: Delays;

  constructor(row: PageRow, delays: Delays) {
    this.id = toGlobalId("FixturePage", row.slug);
    this.slug = row.slug;
    this.title = row.title;
    this.body = row.body;
    this.row = row;
    this.delays = delays;
  }

  /** How long the page takes to read, after `delayMs` (default: slowMs), at most 5 s. */
  readingTime(delayMs: number | null | undefined): Effect.Effect<string> {
    const words = this.body.split(/\s+/).length;
    const delay = Math.min(Math.max(delayMs ?? this.delays.slowMs, 0), 5000);
    return Effect.sleep(delay).pipe(Effect.as(`${Math.max(1, Math.round(words / 200))} min read`));
  }

  sections(): ReadonlyArray<FixtureSection> {
    return this.row.sections.map(
      (section, index) => new FixtureSection(this.slug, section, index, this.delays),
    );
  }
}

const pageBySlug = (slug: unknown, delays: Delays): FixturePage | null => {
  const row = PAGES.find((page) => page.slug === slug);
  return row === undefined ? null : new FixturePage(row, delays);
};

type Resolver = GraphQLFieldResolver<unknown, unknown>;

/** Sets the resolver of `typeName.fieldName`, which `wrap` builds from the current one. */
const resolveWith = (
  schema: GraphQLSchema,
  typeName: string,
  fieldName: string,
  wrap: (current: Resolver | undefined) => Resolver,
): void => {
  const type = schema.getType(typeName);
  const field = isObjectType(type) ? type.getFields()[fieldName] : undefined;
  if (field === undefined) {
    throw new Error(`The fixture schema has no ${typeName}.${fieldName}`);
  }
  field.resolve = wrap(field.resolve);
};

/** Whether `value` is a fixture object of `typename` (only the fixture classes carry theirs). */
const isFixture = (value: unknown, typename: string): boolean =>
  Predicate.hasProperty(value, "__typename") && value.__typename === typename;

const isPage = (value: unknown): value is FixturePage => isFixture(value, "FixturePage");
const isSection = (value: unknown): value is FixtureSection => isFixture(value, "FixtureSection");

/** The page a FixturePage field resolves on. */
const asPage = (source: unknown): FixturePage => {
  if (!isPage(source)) {
    throw new TypeError("A FixturePage field resolved on another object");
  }
  return source;
};

/** The section a FixtureSection field resolves on. */
const asSection = (source: unknown): FixtureSection => {
  if (!isSection(source)) {
    throw new TypeError("A FixtureSection field resolved on another object");
  }
  return source;
};

/**
 * `schema` extended with the fixture types, their resolvers (Effects where they are slow, as the
 * app's are), Query.fixturePage, and Query.node finding a fixture page by its global id.
 */
export const withFixtures = (
  schema: GraphQLSchema,
  delays: Delays = TEST_DELAYS,
): GraphQLSchema => {
  const extended = extendSchema(schema, parse(FIXTURE_SDL));
  resolveWith(
    extended,
    "Query",
    "fixturePage",
    () => (_source, args: { readonly slug?: unknown }) => pageBySlug(args.slug, delays),
  );
  resolveWith(
    extended,
    "Query",
    "node",
    (current) => (source, args: { readonly id?: unknown }, context, info) => {
      const parsed = fromGlobalId(String(args.id));
      if (parsed?.type === "FixturePage") {
        return pageBySlug(parsed.key, delays);
      }
      if (current === undefined) {
        throw new Error("The docs schema has no resolver for Query.node");
      }
      return current(source, args, context, info);
    },
  );
  resolveWith(extended, "FixturePage", "body", () => (source) => asPage(source).body);
  resolveWith(extended, "FixturePage", "slug", () => (source) => asPage(source).slug);
  resolveWith(extended, "FixturePage", "title", () => (source) => asPage(source).title);
  resolveWith(extended, "FixturePage", "sections", () => (source) => asPage(source).sections());
  resolveWith(
    extended,
    "FixturePage",
    "readingTime",
    () => (source, args: { readonly delayMs?: unknown }) =>
      asPage(source).readingTime(typeof args.delayMs === "number" ? args.delayMs : null),
  );
  resolveWith(extended, "FixtureSection", "heading", () => (source) => asSection(source).heading);
  resolveWith(extended, "FixtureSection", "text", () => (source) => asSection(source).text());
  resolveWith(extended, "FixtureSection", "detail", () => (source) => asSection(source).detail());
  return extended;
};

/** A new docs schema with the fixture types. */
export const fixtureSchema = (delays: Delays = TEST_DELAYS): GraphQLSchema =>
  withFixtures(getSchema(), delays);

/** The id the test server trusts a test-only operation by. */
const idOf = (request: ConcreteRequest): string => `fixture:${request.params.name}`;

/**
 * A test-only operation (test/relay/, compiled without persisting) with an id, as the app's
 * persisted ones have, so the app's fetch function sends it: the test server runs its text under
 * that id (fixtureDocuments()).
 */
export const persisted = (request: ConcreteRequest): ConcreteRequest => {
  const { name, operationKind, metadata } = request.params;
  return { ...request, params: { id: idOf(request), text: null, name, operationKind, metadata } };
};

/** The app's persisted documents, and `requests`' texts under the ids persisted() gives them. */
export const fixtureDocuments = (...requests: ReadonlyArray<ConcreteRequest>) => ({
  ...persistedDocuments(),
  ...Object.fromEntries(requests.map((request) => [idOf(request), request.params.text ?? ""])),
});
