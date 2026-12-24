// What app code receives from the engine (src/engine/): its own context and Gratos' info, never the
// engine's; a scalar's plain values; and errors made for the client.
import { describe, expect, it } from "vitest";

import { createServer, GqlError, incremental, maskErrors } from "../src/index.ts";
import type { GqlInfo, GqlSelection, GratosSchema } from "../src/index.ts";
import { gql, post } from "./support/http.ts";
import { basicSchema, makeSchema } from "./support/schema.ts";
import { readSse } from "./support/stream.ts";

const SDL = `
  interface Node { id: ID }
  type Customer implements Node { id: ID name: String address: Address }
  type Address { city: String zip: String }
  type Order implements Node { id: ID total: Int customer: Customer }
  type Query { orders(first: Int): [Order] node: Node }
`;

/** The info of each call of `Order.customer`, for a query on two orders. */
const customerInfos = async (query: string, variables?: unknown) => {
  const seen: Array<GqlInfo> = [];
  const schema = makeSchema(SDL, {
    Query: { orders: () => [{ id: "o-1" }, { id: "o-2" }] },
    Order: {
      customer: (_source, _args, _context, info) => {
        seen.push(info);
        return null;
      },
    },
  });
  const sent = await gql(createServer({ schema }), query, { variables });
  expect(sent.body?.errors).toBeUndefined();
  return seen;
};

/** The selection of the first `Order.customer`. */
const customerSelection = async (query: string, variables?: unknown): Promise<GqlSelection> => {
  const [info] = await customerInfos(query, variables);
  if (info === undefined) {
    throw new Error("Order.customer was not called");
  }
  return info.selection;
};

describe("info", () => {
  it("says which field runs, on which type, where in the result, and with which variables", async () => {
    const infos = await customerInfos(
      "query($first: Int = 2) { list: orders(first: $first) { who: customer { name } } }",
    );
    expect(infos).toHaveLength(2);
    for (const [index, info] of infos.entries()) {
      expect(info.fieldName).toBe("customer");
      expect(info.parentType).toBe("Order");
      expect(info.operationType).toBe("query");
      expect(info.path).toEqual(["list", index, "who"]);
      expect(info.variables).toEqual({ first: 2 });
      expect(info.signal).toBeInstanceOf(AbortSignal);
    }
  });
});

describe("info.selection", () => {
  it("names the fields asked for, by schema name, across aliases and fragments", async () => {
    const selection = await customerSelection(`
      query { orders {
        customer { label: name ...Where }
        customer { ... on Customer { address { zip } } }
      } }
      fragment Where on Customer { address { town: city ...Where2 } }
      fragment Where2 on Address { __typename }
    `);
    expect(selection.names()).toEqual(["name", "address"]);
    expect(selection.has("address")).toBe(true);
    expect(selection.has("address", "city")).toBe(true);
    expect(selection.has("address", "name")).toBe(false);
    expect(selection.has("id")).toBe(false);
    expect(selection.has()).toBe(false);
    expect(selection.at("address").names()).toEqual(["city", "__typename", "zip"]);
    expect(selection.at("address", "zip").names()).toEqual([]);
    expect(selection.at("missing", "zip").names()).toEqual([]);
  });

  it("leaves out what @skip and @include leave out", async () => {
    const query = `query($full: Boolean! = false) { orders { customer {
      id
      name @include(if: $full)
      ... @skip(if: $full) { address { city } }
      ...Zip @include(if: false)
    } } }
    fragment Zip on Customer { address { zip } }`;
    const short = await customerSelection(query);
    expect(short.names()).toEqual(["id", "address"]);
    expect(short.at("address").names()).toEqual(["city"]);
    const full = await customerSelection(query, { full: true });
    expect(full.names()).toEqual(["id", "name"]);
  });

  it("counts what @defer sends later", async () => {
    const seen: Array<ReadonlyArray<string>> = [];
    const schema = makeSchema(SDL, {
      Query: {
        orders: (_source, _args, _context, info) => {
          seen.push(info.selection.names());
          return [];
        },
      },
    });
    const server = createServer({ schema, plugins: [incremental()] });
    const query =
      "{ orders { id ... @defer { total } ... @defer(if: false) { customer { id } } } }";
    await (await server.handle(post({ query }, { accept: "multipart/mixed" }))).text();
    expect(seen).toEqual([["id", "total", "customer"]]);
  });

  it("reads a fragment spread many times once", async () => {
    // Each fragment spreads the next twice: 2^40 paths, were each spread read again.
    const depth = 40;
    const fragments = Array.from({ length: depth }, (_, at) => {
      const next = at + 1 === depth ? "name" : `...F${at + 1} ...F${at + 1}`;
      return `fragment F${at} on Customer { ${next} }`;
    });
    const selection = await customerSelection(
      `{ orders { customer { ...F0 } } } ${fragments.join(" ")}`,
    );
    expect(selection.names()).toEqual(["name"]);
  });
});

describe("the app's context", () => {
  const context = { user: "ada" };

  it("is all a function-valued property receives, with the arguments and info", async () => {
    const seen: Array<ReadonlyArray<unknown>> = [];
    const order = {
      total(...given: ReadonlyArray<unknown>) {
        seen.push([this === order, ...given]);
        return 5;
      },
      marked: (...given: ReadonlyArray<unknown>) => {
        seen.push([true, ...given]);
        return 6;
      },
    };
    const schema = makeSchema(
      `directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION
      type Order { total(vat: Boolean): Int marked: Int @semanticNonNull }
      type Query { order: Order }`,
      { Query: { order: () => order } },
    );
    const server = createServer({ schema, context: () => context });
    const sent = await gql(server, "{ order { total(vat: true) marked } }");
    expect(sent.body).toEqual({ data: { order: { total: 5, marked: 6 } } });
    expect(seen).toEqual([
      [true, { vat: true }, context, expect.objectContaining({ fieldName: "total" })],
      [true, {}, context, expect.objectContaining({ fieldName: "marked" })],
    ]);
    expect(seen.every((given) => given[2] === context)).toBe(true);
  });

  it("is what a subscription without a resolver, and its events, receive", async () => {
    const seen: Array<unknown> = [];
    const schema: GratosSchema = {
      typeDefs: "type Query { a: Int } type Subscription { tick: Int }",
      fields: {},
    };
    const server = createServer({
      schema,
      context: () => context,
      rootValue: {
        async *tick(_args: unknown, given: unknown) {
          seen.push(given);
          yield {
            tick: (_none: unknown, event: unknown) => {
              seen.push(event);
              return 1;
            },
          };
        },
      },
    });
    const response = await server.handle(
      post({ query: "subscription { tick }" }, { accept: "text/event-stream" }),
    );
    expect(readSse(await response.text()).payloads).toEqual([{ data: { tick: 1 } }]);
    expect(seen).toEqual([context, context]);
    expect(seen.every((given) => given === context)).toBe(true);
  });

  it("is what deferred work receives", async () => {
    const seen: Array<unknown> = [];
    const server = createServer({
      schema: basicSchema({
        Query: {
          count: (_source, _args, given) => {
            seen.push(given);
            return 1;
          },
        },
      }),
      context: () => context,
      plugins: [incremental()],
    });
    const response = await server.handle(
      post({ query: "{ ... @defer { count } }" }, { accept: "multipart/mixed" }),
    );
    expect(await response.text()).toContain('"count":1');
    expect(seen).toEqual([context]);
    expect(seen[0]).toBe(context);
  });
});

/** What `parseValue` receives for each use of `json(value:)`. */
const parsed = async (query: string, variables?: unknown) => {
  const seen: Array<unknown> = [];
  const schema: GratosSchema = {
    typeDefs: "scalar Json type Query { json(value: Json): Int }",
    fields: { "Query.json": { resolve: () => 1 } },
    scalars: {
      Json: {
        parseValue: (value) => {
          seen.push(value);
          return value;
        },
      },
    },
  };
  const sent = await gql(createServer({ schema }), query, { variables });
  expect(sent.body?.errors).toBeUndefined();
  return seen.at(-1);
};

describe("a custom scalar", () => {
  it("parses a literal and a variable alike", async () => {
    const value = { text: "a", list: [1, 2.5, true, null], nested: { deep: "b" } };
    const literal = '{ text: "a", list: [1, 2.5, true, null], nested: { deep: "b" } }';
    expect(await parsed(`{ json(value: ${literal}) }`)).toEqual(value);
    expect(await parsed("query($v: Json) { json(value: $v) }", { v: value })).toEqual(value);
  });

  it.each([
    ["9007199254740991", 9_007_199_254_740_991],
    ["9007199254740993", 9_007_199_254_740_993n],
    ["-9007199254740993", -9_007_199_254_740_993n],
    ["1e3", 1000],
    ["OPEN", "OPEN"],
    ['"9007199254740993"', "9007199254740993"],
  ])("receives the literal %s as a plain value", async (literal, value) => {
    expect(await parsed(`{ json(value: ${literal}) }`)).toBe(value);
  });

  it("receives a variable inside a literal as its value", async () => {
    const seen = await parsed('query($id: String) { json(value: { ids: ["a", $id] }) }', {
      id: "b",
    });
    expect(seen).toEqual({ ids: ["a", "b"] });
  });

  it("passes literals through without a parseValue", async () => {
    const schema: GratosSchema = {
      typeDefs: "scalar Json type Query { json(value: Json): Json }",
      fields: { "Query.json": { resolve: (_source, args: { value: unknown }) => args.value } },
      scalars: { Json: {} },
    };
    const sent = await gql(createServer({ schema }), "{ json(value: { a: [1] }) }");
    expect(sent.body).toEqual({ data: { json: { a: [1] } } });
  });

  it("is refused with a parseLiteral, which would no longer run", () => {
    const old = { parseValue: String, parseLiteral: () => "parsed" };
    const schema: GratosSchema = {
      typeDefs: "scalar Token type Query { a: Token }",
      fields: {},
      scalars: { Token: old },
    };
    expect(() => createServer({ schema })).toThrow(/the scalar Token has a parseLiteral/);
  });
});

const throwing = (error: unknown) =>
  createServer({
    schema: basicSchema({
      Query: {
        hello: () => {
          throw error;
        },
      },
    }),
    plugins: [maskErrors()],
  });

describe("GqlError", () => {
  it("reaches the client with its extensions, and never its cause", async () => {
    const error = new GqlError("No such order.", {
      extensions: { code: "NOT_FOUND" },
      cause: new Error("the database says no"),
    });
    const sent = await gql(throwing(error), "{ hello }");
    expect(sent.body?.errors).toEqual([
      {
        message: "No such order.",
        path: ["hello"],
        locations: [{ line: 1, column: 3 }],
        extensions: { code: "NOT_FOUND" },
      },
    ]);
    expect(JSON.stringify(error)).toBe(
      '{"message":"No such order.","extensions":{"code":"NOT_FOUND"}}',
    );
  });

  it("can be copied by a hook, which sends nothing of the original error", async () => {
    const secret = Object.assign(new Error("secret"), { token: "secret" });
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: () => {
            throw secret;
          },
        },
      }),
      plugins: [
        {
          onResult: (payload) => ({
            ...payload,
            errors: payload.errors?.map(({ message: _, path, originalError }) => ({
              message: "Something failed.",
              path,
              originalError,
            })),
          }),
        },
        {
          // It still reaches the next hook.
          onResult: ({ errors }) => {
            expect(errors?.[0]?.originalError).toBe(secret);
          },
        },
      ],
    });
    const sent = await gql(server, "{ hello }");
    expect(sent.body).toEqual({
      data: { hello: null },
      errors: [{ message: "Something failed.", path: ["hello"] }],
    });
  });
});
