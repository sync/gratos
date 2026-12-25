// The engine's schema, built from what Gratos generates (src/engine/schema.ts).
import { Predicate } from "effect";
import { buildSchema } from "graphql";
import type { GqlInfo, GqlScalar, GqlSelection, GratosField, GratosSchema } from "gratos";
import { describe, expect, expectTypeOf, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import { effectSchema } from "../src/effect/index.ts";
import {
  createServer,
  GqlError,
  gqlError,
  incremental,
  isUnexpectedError,
  maskErrors,
  reportErrors,
  withIncrementalDirectives,
} from "../src/index.ts";
import type {
  GqlInfo as ServerInfo,
  GqlResultError,
  GqlScalar as ServerScalar,
  GqlSelection as ServerSelection,
  GratosField as ServerField,
  GratosSchema as ServerSchema,
} from "../src/index.ts";
import { run } from "./support/engine.ts";
import { gate, gql, post } from "./support/http.ts";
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
    // The engine answers synchronously only when every resolver does.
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
      }`,
    fields: {
      "Query.cents": { resolve: (_source, args: { amount: number }) => `${args.amount}` },
      "Query.span": { resolve: (_source, args: { range: unknown }) => JSON.stringify(args.range) },
    },
    scalars: { Dollars: { parseValue: (value) => Number(value) * 100 } },
  };
  const sent = await gql(
    createServer({ schema }),
    "{ cents sent: cents(amount: 5) span sentSpan: span(range: { to: 3 }) }",
  );
  expect(sent.body).toEqual({
    data: {
      cents: "500",
      sent: "500",
      span: '{"from":100,"to":300}',
      sentSpan: '{"from":100,"to":300}',
    },
  });
});

it("parses a client's true and false, though the SDL has the same ones as defaults", async () => {
  const parsed: Array<unknown> = [];
  const schema: GratosSchema = {
    typeDefs: `
      scalar Token
      input Box { token: Token, on: Token = true, off: [Token] = [false] }
      type Query { echo(token: Token = true, box: Box, flag: Boolean = false): String }`,
    fields: { "Query.echo": { resolve: (_source, args: object) => JSON.stringify(args) } },
    scalars: {
      Token: {
        parseValue: (value) => {
          parsed.push(value);
          if (typeof value !== "string") {
            throw new TypeError("not a string");
          }
          return value;
        },
      },
    },
  };
  const server = createServer({ schema });
  const defaults = await gql(server, "{ echo(box: {}) }");
  expect(defaults.body).toEqual({
    data: { echo: '{"token":true,"box":{"on":true,"off":[false]},"flag":false}' },
  });
  expect(parsed).toEqual([]);

  for (const query of [
    "{ echo(token: true) }",
    "{ echo(token: false) }",
    "{ echo(box: { token: true }) }",
    "{ echo(box: { off: [false] }) }",
    "query ($token: Token = true) { echo(token: $token) }",
  ]) {
    parsed.length = 0;
    const { body } = await gql(server, query);
    expect(JSON.stringify(body), query).toContain(String.raw`Expected a value of type \"Token\"`);
    expect(parsed, query).toEqual([query.includes("true")]);
  }
});

/** Whether a null for @stream's `if` of this type is refused, for a variable declared so. */
const refused = async (type: string, declared: string, variables: object): Promise<boolean> => {
  const streamed = createServer({
    schema: {
      typeDefs: `
        directive @stream(if: ${type} = true, label: String, initialCount: Int! = 0) on FIELD
        type Query { list: [Int] }`,
      fields: { "Query.list": { resolve: () => [1, 2] } },
    },
  });
  const query = `query ($x: ${declared}) { list @stream(if: $x) }`;
  const accept = "multipart/mixed, application/json";
  const response = await streamed.handle(post({ query, variables }, { accept }));
  const text = await response.text();
  const isRefused = text.includes("Expected a non-null input value.");
  expect(isRefused || text.includes('"list":')).toBe(true);
  return isRefused;
};

describe("what the engine folder adds to gqqql", () => {
  const typeDefs = `
    type Item { n: Int }
    type Query { a: Int, items: [Item], failed: Int, failedItems: [Int] }`;

  it("collects an async list that is not streamed", async () => {
    const schema: GratosSchema = {
      typeDefs,
      fields: {
        "Query.items": {
          async *resolve() {
            yield { n: 1 };
            await Promise.resolve();
            yield { n: 2 };
          },
        },
      },
    };
    const query = "{ items { n } }";
    const expected = { data: { items: [{ n: 1 }, { n: 2 }] } };
    for (const plugins of [[], [incremental()]]) {
      const { body } = await gql(createServer({ schema, plugins }), query);
      expect(body).toEqual(expected);
    }
  });

  it("closes a list's source that opens after the client left", async () => {
    const opened = gate<AsyncIterable<number>>();
    const closed = gate();
    const called = gate();
    const schema = makeSchema("type Query { items: [Int] }", {
      Query: {
        items: () => {
          called.resolve();
          return opened.promise;
        },
      },
    });
    const client = new AbortController();
    const answer = createServer({ schema }).handle(
      new Request(post({ query: "{ items }" }), { signal: client.signal }),
    );
    await called.promise;
    client.abort();
    expect((await answer).status).toBe(499);
    opened.resolve({
      [Symbol.asyncIterator]: () => ({
        next: () => gate<never>().promise,
        return: () => {
          closed.resolve();
          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    });
    await closed.promise;
  });

  it("takes an Error a resolver returns, or puts in a list, as that field's error", async () => {
    const schema: GratosSchema = {
      typeDefs,
      fields: {
        "Query.failed": { resolve: () => new GqlError("returned") },
        "Query.failedItems": { resolve: () => [1, new GqlError("in a list"), 3] },
      },
    };
    const { body } = await gql(createServer({ schema }), "{ failed failedItems }");
    expect(body).toMatchObject({
      data: { failed: null, failedItems: [1, null, 3] },
      errors: [
        { message: "returned", path: ["failed"] },
        { message: "in a list", path: ["failedItems", 1] },
      ],
    });
  });

  it("takes a thrown undefined as an unexpected error, for maskErrors() to hide", async () => {
    const reported: Array<GqlResultError> = [];
    const schema: GratosSchema = {
      typeDefs,
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what is tested.
      fields: { "Query.failed": { resolve: () => Promise.reject() } },
    };
    const plugins = [reportErrors((error) => reported.push(error)), maskErrors()];
    const { body } = await gql(createServer({ schema, plugins }), "{ failed }");
    expect(body).toMatchObject({ errors: [{ message: "Unexpected error.", path: ["failed"] }] });
    expect(reported.map(isUnexpectedError)).toEqual([true]);
  });

  it("gives each call its own arguments, which it may change", async () => {
    const schema: GratosSchema = {
      typeDefs: `
        scalar Json
        input Range { of: [Int!] }
        type Row { take(ids: [[Int]], range: Range, json: Json, first: Int): String }
        type Query { rows: [Row] }`,
      fields: {
        "Query.rows": { resolve: () => [{}, {}] },
        "Row.take": {
          resolve: (_row, args: { ids: Array<Array<number>>; range: { of: Array<number> } }) => {
            const seen = JSON.stringify(args);
            args.ids[0]?.shift();
            args.range.of.push(3);
            Object.assign(args, { first: 9 });
            return `${seen} ${String(Object.getPrototypeOf(args.range))}`;
          },
        },
      },
    };
    const { body } = await gql(
      createServer({ schema }),
      "query ($n: Int) { rows { take(ids: [[1, 2]], range: { of: [1] }, json: { a: 1 }, first: $n) } }",
      { variables: { n: 1 } },
    );
    const take = '{"ids":[[1,2]],"range":{"of":[1]},"json":{"a":1},"first":1} null';
    expect(body).toEqual({ data: { rows: [{ take }, { take }] } });
  });

  describe("a mutation that must not start", () => {
    const written: Array<string> = [];
    const server = createServer({
      schema: {
        typeDefs: `
          input Choice @oneOf { y: Int z: Int }
          directive @chosen(by: Choice) on MUTATION | FRAGMENT_DEFINITION
          type Query { a: Int }
          type Mutation { write(choice: Choice, n: Int): Int }`,
        fields: {
          "Mutation.write": {
            resolve: (_source, _args, _context, info: GqlInfo) => {
              written.push(String(info.path[0]));
              return 1;
            },
          },
        },
      },
      plugins: [incremental()],
    });

    it.each([
      [
        "a nullable variable for a @oneOf field, though it has a default",
        "mutation ($c: Int = 2) { before: write ...F } fragment F on Mutation { after: write(choice: { y: $c }) }",
        {},
        "Variable $c is not compatible with its input position.",
      ],
      [
        "one in a directive of the operation itself",
        "mutation ($c: Int = 2) @chosen(by: { y: $c }) { write }",
        {},
        "Variable $c is not compatible with its input position.",
      ],
      [
        "one in a directive of a fragment itself",
        "mutation ($c: Int = 2) { ...F } fragment F on Mutation @chosen(by: { y: $c }) { write }",
        {},
        "Variable $c is not compatible with its input position.",
      ],
      [
        "a null for @skip",
        "mutation ($c: Boolean = true) { a: write ...F } fragment F on Mutation { b: write @skip(if: $c) }",
        { c: null },
        "Expected a non-null input value.",
      ],
      [
        "a null for @include",
        "mutation ($c: Boolean = true) { a: write ... @include(if: $c) { b: write } }",
        { c: null },
        "Expected a non-null input value.",
      ],
    ])("%s", async (_name, query, variables, message) => {
      written.length = 0;
      const { status, body } = await gql(server, query, { variables });
      expect(body).toMatchObject({ errors: [{ message }] });
      // Validation refuses the first ones. A null condition fails the fields beside it instead.
      const isRefused = message.startsWith("Variable");
      expect(status).toBe(isRefused ? 400 : 200);
      expect(body?.data).toBe(isRefused ? undefined : null);
      expect(written).toEqual([]);
    });

    it.each([
      ["mutation ($c: Int! = 2) { a: write(choice: { y: $c }) }", {}, ["a"]],
      ["mutation ($c: Boolean = true) { a: write b: write @skip(if: $c) }", {}, ["a"]],
      [
        "mutation ($c: Boolean = true) { a: write b: write @skip(if: $c) }",
        { c: false },
        ["a", "b"],
      ],
      // Another operation's variable of that name.
      [
        "mutation M($c: Int) { a: write(n: $c) } query Q($c: Boolean = true) { a @skip(if: $c) }",
        { c: null },
        ["a"],
      ],
    ])("but %s with %j does", async (query, variables, expected) => {
      written.length = 0;
      const extra = query.startsWith("mutation M") ? { operationName: "M" } : {};
      await gql(server, query, { variables, ...extra });
      expect(written).toEqual(expected);
    });
  });

  it("reads a null for a directive's `if` as the schema types it", async () => {
    expect(await refused("Boolean!", "Boolean", { x: null })).toBe(true);
    expect(await refused("Boolean!", "Boolean = null", {})).toBe(true);
    expect(await refused("Boolean!", "Boolean", {})).toBe(false);
    expect(await refused("Boolean", "Boolean", { x: null })).toBe(false);
    expect(await refused("Boolean", "Boolean = null", {})).toBe(false);
  });

  it("fails an object whose fields' condition is null, though its resolver read the selection", async () => {
    const ran: Array<string> = [];
    const schema: GratosSchema = {
      typeDefs: "type Query { box: Box } type Box { x: Int y: Int }",
      fields: {
        "Query.box": {
          resolve: (_source, _args, _context, info: GqlInfo) => {
            ran.push([...info.selection.names()].join());
            return {};
          },
        },
        "Box.x": { resolve: () => ran.push("x") },
      },
    };
    const server = createServer({ schema });
    for (const name of ["include", "skip"]) {
      const query = `query ($v: Boolean = true) { box { x y @${name}(if: $v) } }`;
      const { body } = await gql(server, query, { variables: { v: null } });
      expect(body).toMatchObject({ data: { box: null }, errors: [{ path: ["box"] }] });
    }
    expect(ran).toEqual(["x", "x"]);
  });

  it("refuses an introspection that nests a type's lists three deep", async () => {
    const server = createServer({ schema: makeSchema(typeDefs) });
    const nested = (depth: number): string =>
      depth === 0 ? "name" : `fields { type { ${nested(depth - 1)} } }`;
    const { body: allowed } = await gql(server, `{ __type(name: "Item") { ${nested(2)} } }`);
    expect(allowed).not.toHaveProperty("errors");
    const { body } = await gql(server, `{ __type(name: "Item") { ${nested(3)} } }`);
    expect(body).toMatchObject({ errors: [{ message: "Maximum introspection depth exceeded" }] });
  });

  it("reports at most 100 validation errors", async () => {
    const server = createServer({ schema: makeSchema(typeDefs) });
    const unknown = Array.from({ length: 300 }, (_, index) => `x${String(index)}`).join(" ");
    const { body } = await gql(server, `{ ${unknown} }`);
    expect(body).toHaveProperty("errors.length", 100);
  });
});
