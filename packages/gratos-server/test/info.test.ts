// What app code receives from the engine (src/engine/): its own context and Gratos' info, never the
// engine's; a scalar's plain values; and errors made for the client.
import { describe, expect, it, vi } from "vitest";

import {
  createServer,
  gqlError,
  GqlError,
  incremental,
  mapPayloadErrors,
  maskErrors,
  reportErrors,
  trustedDocuments,
} from "../src/index.ts";
import type { GqlInfo, GqlResultError, GqlSelection, GratosSchema, Plugin } from "../src/index.ts";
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
  // A test's fragments ask for more names than maxQueryLength allows.
  const sent = await gql(createServer({ schema, maxQueryLength: Infinity }), query, { variables });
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

  it("leaves out a fragment that cannot apply", async () => {
    const selection = await customerSelection(`
      { orders { customer {
        id
        ... on Node { ... on Order { total } ... on Customer { name } ...OnOrder ...OnNode }
      } } }
      fragment OnOrder on Order { total }
      fragment OnNode on Node { ... on Customer { address { city } } }
    `);
    expect(selection.names()).toEqual(["id", "name", "address"]);
    expect(selection.at("address").names()).toEqual(["city"]);
  });

  it("has what is asked of any type an interface's field may be", async () => {
    const seen: Array<GqlSelection> = [];
    const schema = makeSchema(SDL, {
      Query: {
        node: (_source, _args, _context, info) => {
          seen.push(info.selection);
          return null;
        },
      },
    });
    const query = `{ node {
      ... on Customer { ...Named }
      ... on Order { customer { ...Named } ...Named }
    } }
    fragment Named on Node { id ... on Customer { address { zip } } ... on Order { total } }`;
    expect((await gql(createServer({ schema }), query)).body).toEqual({ data: { node: null } });
    const [selection] = seen;
    expect(selection?.names()).toEqual(["id", "address", "customer", "total"]);
    expect(selection?.at("customer").names()).toEqual(["id", "address"]);
    expect(selection?.at("customer", "address").names()).toEqual(["zip"]);
  });

  it("reads many aliases on an interface with many types quickly", async () => {
    const count = 20;
    const types = Array.from({ length: count }, (_, at) => `type T${at} implements P { a: P }`);
    let found: boolean | undefined;
    let took = Infinity;
    const schema = makeSchema(`interface P { a: P } type Query { p: P } ${types.join(" ")}`, {
      Query: {
        p: (_source, _args, _context, info) => {
          const start = performance.now();
          found = info.selection.has("a", "a");
          took = performance.now() - start;
          return null;
        },
      },
    });
    const aliases = Array.from({ length: 40 }, (_, at) => `f${at}: a { __typename }`);
    const sent = await gql(createServer({ schema }), `{ p { ${aliases.join(" ")} } }`);
    expect(sent.body).toEqual({ data: { p: null } });
    expect(found).toBe(false);
    expect(took).toBeLessThan(200);
  });

  it("fails a field at once when its selection is too large to read", async () => {
    // 1,000 types that could each have every one of 100 aliases: gqqql refuses past 65,536 steps.
    const types = Array.from({ length: 1000 }, (_, at) => `type T${at} implements P { a: P }`);
    const schema = makeSchema(`interface P { a: P } type Query { p: P } ${types.join(" ")}`, {
      Query: { p: (_source, _args, _context, info) => (info.selection.has("a", "a") ? {} : null) },
    });
    const aliases = Array.from({ length: 100 }, (_, at) => `f${at}: a { __typename }`);
    const server = createServer({ schema });
    const start = performance.now();
    const sent = await gql(server, `{ p { ${aliases.join(" ")} } }`);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(sent.body).toMatchObject({ data: { p: null }, errors: [{ path: ["p"] }] });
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

/** A server whose `box(value:)` takes a Box, `{ key, list }`, and gives its key. */
const boxes = () => {
  const schema: GratosSchema = {
    typeDefs: "scalar Box type Query { box(value: Box): String }",
    fields: { "Query.box": { resolve: (_source, args: { value: string }) => args.value } },
    scalars: {
      Box: {
        parseValue: (value) => {
          if (typeof value !== "object" || value === null || !("key" in value)) {
            throw new TypeError("a Box needs a key");
          }
          return typeof value.key === "string" ? value.key : undefined;
        },
      },
    },
  };
  return createServer({ schema });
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

  it("parses a literal that holds a variable once the variable has its value", async () => {
    const query = "query($v: String) { box(value: { key: $v, list: [$v] }) }";
    expect((await gql(boxes(), query, { variables: { v: "a" } })).body).toEqual({
      data: { box: "a" },
    });
  });

  it("says why it refuses a literal that holds a variable, for each request", async () => {
    const server = boxes();
    const query = "query($v: Boolean) { box(value: { key: $v }) }";
    for (const [variables, reason] of [
      [{}, 'Expected a value of type "Box": a Box needs a key'],
      [{ v: true }, 'Expected a value of type "Box".'],
      [{}, 'Expected a value of type "Box": a Box needs a key'],
    ] as const) {
      const sent = await gql(server, query, { variables });
      expect(sent.body?.data).toEqual({ box: null });
      expect(sent.error?.message).toBe(reason);
    }
  });

  it("leaves a variable without a value out of an object, and makes it null in a list", async () => {
    expect(
      await parsed(
        "query($v: String) { json(value: { key: $v, list: [$v, 1], deep: { v: $v } }) }",
      ),
    ).toEqual({ list: [null, 1], deep: {} });
  });

  it("reads a large integer of a default as the resolver's own code does, and can be introspected", async () => {
    const seen: Array<unknown> = [];
    const schema: GratosSchema = {
      typeDefs: `
        scalar Json
        input In { deep: [Json] = [9007199254740993] }
        type Query { json(value: Json = 9007199254740993, in: In = {}): Int }
      `,
      fields: {
        "Query.json": {
          resolve: (_source, args: unknown) => {
            seen.push(args);
            return 1;
          },
        },
      },
    };
    const server = createServer({ schema });
    await gql(server, "{ json }");
    const n = 9_007_199_254_740_992;
    expect(seen).toEqual([{ value: n, in: { deep: [n] } }]);
    const introspected = await gql(
      server,
      '{ __type(name: "Query") { fields { args { name defaultValue } } } }',
    );
    expect(introspected.body?.errors).toBeUndefined();
    expect(JSON.stringify(introspected.body)).toContain('"9007199254740993"');
  });

  it("passes a large integer through as a variable's is, so it can be sent back", async () => {
    const schema: GratosSchema = {
      typeDefs: "scalar Json type Query { json(value: Json): Json }",
      fields: { "Query.json": { resolve: (_source, args: { value: unknown }) => args.value } },
    };
    const server = createServer({ schema });
    const query = "query($n: Json) { json(value: $n) }";
    const sent = '{"data":{"json":{"n":[9007199254740992]}}}';
    const bodies = [
      `{"query":"{ json(value: { n: [9007199254740993] }) }"}`,
      `{"query":"${query}","variables":{"n":{"n":[9007199254740993]}}}`,
    ];
    for (const body of bodies) {
      const headers = { "content-type": "application/json", accept: "application/json" };
      const request = new Request("http://localhost/graphql", { method: "POST", headers, body });
      expect(await (await server.handle(request)).text()).toBe(sent);
    }
  });

  it("refuses with a GqlError's own message, which does not quote the value", async () => {
    const schema: GratosSchema = {
      typeDefs: "scalar Token type Query { x(token: Token): Int }",
      fields: { "Query.x": { resolve: () => 1 } },
      scalars: {
        Token: {
          parseValue: () => {
            throw gqlError("Invalid token", 422, { code: "TOKEN" });
          },
        },
      },
    };
    const server = createServer({ schema, plugins: [maskErrors()] });
    const bodies = [
      { query: "query($x: Token) { x(token: $x) }", variables: { x: "private-input" } },
      { query: '{ x(token: "private-input") }' },
    ];
    for (const body of bodies) {
      const text = await (await server.handle(post(body))).text();
      expect(text).toContain("Invalid token");
      expect(text).toContain('"code":"TOKEN"');
      expect(text).not.toContain("private-input");
    }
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
        extensions: { coordinate: "Query.hello", code: "NOT_FOUND" },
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

describe("an error a hook copies", () => {
  /** What an app may do to every error, before `maskErrors()` in the list. */
  const copying: Plugin = {
    onResult: (payload) =>
      mapPayloadErrors(payload, (error) => ({
        ...error,
        extensions: { ...error.extensions, requestId: "r-1" },
      })),
  };
  const failing = (error: unknown) =>
    createServer({
      schema: basicSchema({
        Query: {
          hello: () => {
            throw error;
          },
        },
      }),
      plugins: [incremental(), copying, maskErrors()],
    });

  it.each([
    ["a single result", "{ hello }", "application/json"],
    ["the 2022 format", "{ count ... @defer { hello } }", "multipart/mixed"],
    ["the v0.2 format", "{ count ... @defer { hello } }", "multipart/mixed; incrementalSpec=v0.2"],
    [
      "Relay's payloads",
      '{ count ... @defer(label: "late") { hello } }',
      "multipart/mixed; incrementalSpec=relay",
    ],
  ])("is still masked, in %s", async (_name, query, accept) => {
    const response = await failing(new Error("SECRET")).handle(post({ query }, { accept }));
    const text = await response.text();
    expect(text).toContain("Unexpected error.");
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("originalError");
  });

  it("keeps the message of an error made for the client", async () => {
    expect((await gql(failing(gqlError("Try again.", 409)), "{ hello }")).error).toEqual({
      message: "Try again.",
      path: ["hello"],
      extensions: { coordinate: "Query.hello", http: { status: 409 }, requestId: "r-1" },
    });
    // Refused before the execution: the engine never made an error of it.
    const refusing = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onExecute: () => {
            throw gqlError("Try again.", 409);
          },
        },
        copying,
      ],
    });
    const sent = await gql(refusing, "{ hello }");
    expect(sent.status).toBe(409);
    expect(sent.error?.message).toBe("Try again.");
  });
});

describe("an error the hooks read", () => {
  it("is a copy: the app's own, frozen or shared, is left alone", async () => {
    const error = Object.freeze(Object.assign(new Error("SECRET"), { path: ["users"] }));
    const seen: Array<GqlResultError> = [];
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: () => {
            throw error;
          },
        },
      }),
      plugins: [
        {
          onResult: ({ errors = [] }) => {
            seen.push(...errors);
          },
        },
        maskErrors(),
      ],
    });
    expect((await gql(server, "{ hello }")).body).toEqual({
      data: { hello: null },
      errors: [{ message: "Unexpected error.", path: ["hello"] }],
    });
    expect(seen[0]?.originalError).toBe(error);
  });

  it("is masked, at the field's path, when the error thrown has a path of its own", async () => {
    const thrown = Object.assign(new Error("SECRET"), { path: ["users", "email"] });
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: () => {
            throw thrown;
          },
        },
      }),
      plugins: [maskErrors()],
    });
    expect((await gql(server, "{ hello }")).body?.errors).toEqual([
      { message: "Unexpected error.", path: ["hello"] },
    ]);
  });

  it("is sent as its public members without a result hook too", async () => {
    const thrown = Object.assign(new GqlError("safe"), {
      token: "SECRET",
      toJSON() {
        return { ...this };
      },
    });
    const server = createServer({
      schema: basicSchema({
        Query: {
          hello: () => {
            throw thrown;
          },
        },
      }),
    });
    expect((await gql(server, "{ hello }")).body?.errors).toEqual([
      { message: "safe", path: ["hello"], extensions: { coordinate: "Query.hello" } },
    ]);
  });

  it("is masked when a hook made it of an unexpected one, and another copies it", async () => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onResult: (payload) => ({
            ...payload,
            errors: [{ message: "SECRET", originalError: new Error("SECRET") }],
          }),
        },
        { onResult: (payload) => mapPayloadErrors(payload, (error) => ({ ...error })) },
        maskErrors(),
      ],
    });
    expect((await gql(server, "{ count }")).body?.errors).toEqual([
      { message: "Unexpected error." },
    ]);
  });
});

describe("an error a hook makes", () => {
  it("is read once from the payload, whose getter may answer only once", async () => {
    const errors = vi.fn((): ReadonlyArray<GqlResultError> => [{ message: "once" }]);
    const server = createServer({
      schema: basicSchema(),
      plugins: [
        {
          onResult: () => ({
            data: null,
            get errors() {
              return errors();
            },
          }),
        },
      ],
    });
    expect((await gql(server, "{ count }")).body).toEqual({
      data: null,
      errors: [{ message: "once" }],
    });
    expect(errors).toHaveBeenCalledOnce();
  });

  it("keeps the message of a GqlError it copies", async () => {
    const denied: GqlResultError = gqlError("Denied", 403);
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onResult: () => ({ errors: [{ ...denied, path: ["count"] }] }) }, maskErrors()],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.status).toBe(403);
    expect(sent.body?.errors).toEqual([
      { message: "Denied", path: ["count"], extensions: { http: { status: 403 } } },
    ]);
  });

  const secret = { cause: "SECRET", stack: "SECRET", token: "SECRET" };
  const made: ReadonlyArray<readonly [string, GqlResultError]> = [
    ["a plain object", { message: "safe", ...secret }],
    ["an Error", Object.assign(new Error("safe"), secret)],
    [
      "one with its own toJSON",
      Object.assign(new Error("safe"), {
        ...secret,
        toJSON() {
          return { ...this };
        },
      }),
    ],
    [
      "a GqlError with its own toJSON",
      Object.assign(new GqlError("safe"), {
        ...secret,
        toJSON() {
          return { ...this };
        },
      }),
    ],
    ["one with an originalError", { message: "safe", originalError: new Error("SECRET") }],
  ];

  it.each(made)("sends only what a client may see: %s", async (_name, error) => {
    const server = createServer({
      schema: basicSchema(),
      plugins: [{ onResult: (payload) => ({ ...payload, errors: [error] }) }],
    });
    const sent = await gql(server, "{ count }");
    expect(sent.body?.errors).toEqual([{ message: "safe" }]);
  });
});

describe("a plugin of Gratos 0.9", () => {
  it("is refused when it has a wrapExecution, which would no longer run", () => {
    const wrapping = { name: "als", wrapExecution: (_request: Request, run: () => void) => run() };
    expect(() => createServer({ schema: basicSchema(), plugins: [wrapping] })).toThrow(
      /the plugin als has a wrapExecution hook, which no longer exists/,
    );
  });

  it("lets no request through a check on the context onExecute no longer has", async () => {
    interface Removed {
      readonly contextValue?: { readonly blocked: boolean };
      readonly abortSignal?: AbortSignal;
      readonly hideSuggestions?: boolean;
    }
    const refuse = (args: Removed | undefined): undefined => {
      if (args?.contextValue?.blocked === true) {
        throw gqlError("Blocked", 403);
      }
      return undefined;
    };
    const hooks = [
      (_input: unknown, args?: Removed) => refuse(args),
      (_input: unknown, args: Removed = {}) => refuse(args),
      (...all: readonly [unknown, Removed?]) => refuse(all[1]),
      (_input: unknown, args?: Removed) => refuse({ ...args }),
      // Each gave 0.9 a reason to go on to the check.
      (_input: unknown, args?: Removed) => (args?.abortSignal ? refuse(args) : undefined),
      (_input: unknown, args?: Removed) => (args?.hideSuggestions ? refuse(args) : undefined),
    ];
    for (const onExecute of hooks) {
      const hello = vi.fn(() => "hi");
      const reported: Array<string> = [];
      const server = createServer<{ readonly blocked: boolean }>({
        schema: basicSchema({ Query: { hello } }),
        context: () => ({ blocked: true }),
        plugins: [
          { onExecute },
          reportErrors((error) => reported.push(error.originalError?.message ?? "")),
        ],
      });
      expect((await gql(server, "{ hello }")).status).toBe(500);
      expect(hello).not.toHaveBeenCalled();
      expect(reported).toEqual([expect.stringContaining("onExecute has no second argument")]);
    }
  });
});

describe("onReady's validate", () => {
  it("tells the developer what is wrong with a document", () => {
    expect(() =>
      createServer({
        schema: basicSchema(),
        plugins: [maskErrors(), trustedDocuments({ documents: { a: "{ helo }" } })],
      }),
    ).toThrow(/Field helo is not defined on Query/);
  });
});
