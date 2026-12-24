// The engine's schema, built from what Gratos generates (src/engine/schema.ts).
import { Predicate } from "effect";
import { assertEnumType, assertInputObjectType, buildSchema } from "graphql";
import type { GqlInfo, GqlScalar, GqlSelection, GratosField, GratosSchema } from "gratos";
import { describe, expect, expectTypeOf, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import { effectSchema } from "../src/effect/index.ts";
import { createServer, gqlError, withIncrementalDirectives } from "../src/index.ts";
import type {
  GqlInfo as ServerInfo,
  GqlScalar as ServerScalar,
  GqlSelection as ServerSelection,
  GratosField as ServerField,
  GratosSchema as ServerSchema,
} from "../src/index.ts";
import { run } from "./support/engine.ts";
import { gql, post } from "./support/http.ts";
import { makeSchema } from "./support/schema.ts";
import { readSse } from "./support/stream.ts";

const NON_NULL = "directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION";
const options = {
  failure: () => gqlError("failed", 400),
  isFailure: (_error: unknown): _error is never => false,
};
const NULL_MESSAGE = "Cannot return null for semantically non-nullable field.";

describe("GratosSchema", () => {
  it("is the same type in gratos and gratos-server", () => {
    expectTypeOf<ServerSchema>().toEqualTypeOf<GratosSchema>();
    expectTypeOf<ServerField>().toEqualTypeOf<GratosField>();
    expectTypeOf<ServerSelection>().toEqualTypeOf<GqlSelection>();
    expectTypeOf<ServerInfo>().toEqualTypeOf<GqlInfo>();
    expectTypeOf<ServerScalar<Date>>().toEqualTypeOf<GqlScalar<Date>>();
  });

  it.each([
    ["createServer", (schema: GratosSchema) => createServer({ schema })],
    ["effectSchema", (schema: GratosSchema) => effectSchema(schema, options)],
    ["withIncrementalDirectives", withIncrementalDirectives],
  ])("is refused by %s, with what to do, when an older Gratos generated it", (_name, use) => {
    const older: unknown = buildSchema("type Query { a: Int }");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what an older schema.ts exports.
    expect(() => use(older as GratosSchema)).toThrow(/not a GratosSchema\. Run `gratos` again/);
  });

  it("refuses a reader of its annotations in graphql-js extensions, where Gratos 0.9 had them", () => {
    const annotations = [{ name: "assert", args: {} }];
    const coordinates = [
      "Query",
      "Query.a",
      "Query.a(b:)",
      "Status.OPEN",
      "Filter.c",
      "@assert(is:)",
    ];
    const schema = buildEngineSchema({
      ...makeSchema(`
        directive @assert(is: Int) on OBJECT | FIELD_DEFINITION
        enum Status { OPEN CLOSED }
        input Filter { c: Int }
        type Query { a(b: Filter): Status plain: Int }`),
      directives: Object.fromEntries(coordinates.map((at) => [at, annotations])),
    });
    const query = schema.getQueryType();
    const { a, plain } = query?.getFields() ?? {};
    const elements = [
      query,
      a,
      a?.args[0],
      assertEnumType(schema.getType("Status")).getValue("OPEN"),
      assertInputObjectType(schema.getType("Filter")).getFields()["c"],
      schema.getDirective("assert")?.args[0],
    ];
    for (const element of elements) {
      // JSON.stringify reads every property, as an app's own code reads this one.
      expect(() => JSON.stringify(element?.extensions)).toThrow(
        /no longer in graphql-js extensions/,
      );
    }
    expect(plain?.extensions).toEqual({});
  });

  it("may have an interface's field, which never runs", async () => {
    const schema: GratosSchema = {
      typeDefs: `
        interface Node { id: ID }
        type Order implements Node { id: ID }
        type Query { node: Node }`,
      fields: {
        "Node.id": { resolve: () => "of the interface" },
        "Query.node": { resolve: () => ({ __typename: "Order", id: "o-1" }) },
      },
    };
    const sent = await gql(createServer({ schema }), "{ node { id } }");
    expect(sent.body).toEqual({ data: { node: { id: "o-1" } } });
  });

  it.each([
    ["fields", { fields: { "Query.b": { resolve: () => 1 } } }, "Query.b"],
    ["resolveType", { resolveType: { Query: () => "Query" } }, "Query"],
    ["scalars", { scalars: { Date: {} } }, "Date"],
    ["directives", { directives: { "Query.b": [{ name: "assert", args: {} }] } }, "Query.b"],
  ])(
    "is refused when its %s name something else in its typeDefs, or nothing",
    (part, extra, key) => {
      const schema = { ...makeSchema("type Query { a: Int }"), ...extra };
      expect(() => buildEngineSchema(schema)).toThrow(`the schema's ${part} has "${key}"`);
    },
  );
});

describe("@semanticNonNull", () => {
  it("makes a null value a field error: from a resolver, its promise, or a plain property", async () => {
    const schema = makeSchema(
      `${NON_NULL}
      type Query {
        now: Int @semanticNonNull
        later: Int @semanticNonNull
        item: Item
        fine: Int @semanticNonNull
        items: [Int] @semanticNonNull(levels: [1])
        unmarked: Int
      }
      type Item { name: String @semanticNonNull }`,
      {
        Query: {
          now: () => null,
          later: () => Promise.resolve(null),
          item: () => ({}),
          fine: () => 1,
          items: () => null,
          unmarked: () => null,
        },
      },
    );
    const sent = await gql(
      createServer({ schema }),
      "{ now later item { name } fine items unmarked }",
    );
    expect(sent.body).toMatchObject({
      data: { now: null, later: null, item: { name: null }, fine: 1, items: null, unmarked: null },
    });
    const errors = sent.body?.errors ?? [];
    expect(errors.map(({ message, path }) => [message, path])).toEqual(
      expect.arrayContaining([
        [NULL_MESSAGE, ["now"]],
        [NULL_MESSAGE, ["later"]],
        [NULL_MESSAGE, ["item", "name"]],
      ]),
    );
    expect(errors).toHaveLength(3);
  });

  it("is checked with no promise when the value is there", () => {
    const schema = makeSchema(`${NON_NULL} type Query { a: Int @semanticNonNull }`, {
      Query: { a: () => 1 },
    });
    // graphql-js answers synchronously only when every resolver does.
    expect(run(schema, "{ a }")).toEqual({ data: { a: 1 } });
  });

  it("covers a subscription's events, not its source", async () => {
    const schema: GratosSchema = {
      typeDefs: `${NON_NULL} type Query { a: Int } type Subscription { n: Int @semanticNonNull }`,
      fields: {
        "Subscription.n": {
          async *subscribe() {
            yield null;
            yield 2;
          },
          resolve: (event: unknown) => event,
        },
      },
    };
    const response = await createServer({ schema }).handle(
      post({ query: "subscription { n }" }, { accept: "text/event-stream" }),
    );
    const { payloads } = readSse(await response.text());
    expect(payloads[0]).toMatchObject({ data: { n: null }, errors: [{ message: NULL_MESSAGE }] });
    expect(payloads[1]).toEqual({ data: { n: 2 } });
  });
});

it("uses the app's scalar functions and type resolvers", async () => {
  const schema: GratosSchema = {
    typeDefs: `
      scalar Date
      scalar Raw
      interface Node { id: ID }
      type Order implements Node { id: ID }
      type Query { next(date: Date, raw: Raw): Date node: Node raw(raw: Raw): Raw }`,
    fields: {
      "Query.next": { resolve: (_source, args: { date: Date }) => args.date },
      "Query.node": { resolve: () => ({ id: "o-1" }) },
      "Query.raw": { resolve: (_source, args: { raw: unknown }) => args.raw },
    },
    resolveType: { Node: () => "Order" },
    scalars: {
      Date: {
        serialize: (value) => (Predicate.isDate(value) ? value.toISOString() : null),
        parseValue: (value) => new Date(String(value)),
      },
      Raw: {},
    },
  };
  const server = createServer({ schema });
  // Without a parseLiteral, a literal goes through parseValue.
  const sent = await gql(
    server,
    '{ next(date: "2026-01-02") node { __typename id } raw(raw: { a: [1] }) }',
  );
  expect(sent.body).toEqual({
    data: {
      next: "2026-01-02T00:00:00.000Z",
      node: { __typename: "Order", id: "o-1" },
      raw: { a: [1] },
    },
  });
});

it("gives a resolver its argument's default as the SDL has it, and parses only what a client sends", async () => {
  const schema: GratosSchema = {
    typeDefs: `
      scalar Dollars
      input Range { from: Dollars = 100 to: Dollars }
      type Query {
        cents(amount: Dollars = 500): String
        span(range: Range = { to: 300 }): String
        text(range: Range = { to: 300 }): String
      }`,
    fields: {
      "Query.cents": { resolve: (_source, args: { amount: number }) => `${args.amount}` },
      "Query.span": { resolve: (_source, args: { range: unknown }) => JSON.stringify(args.range) },
      // An ordinary object, with its prototype's methods.
      "Query.text": { resolve: (_source, args: { range: object }) => args.range.toString() },
    },
    scalars: { Dollars: { parseValue: (value) => Number(value) * 100 } },
  };
  const sent = await gql(
    createServer({ schema }),
    "{ cents sent: cents(amount: 5) text span sentSpan: span(range: { to: 3 }) }",
  );
  expect(sent.body).toEqual({
    data: {
      cents: "500",
      sent: "500",
      text: "[object Object]",
      span: '{"from":100,"to":300}',
      sentSpan: '{"from":100,"to":300}',
    },
  });
});
