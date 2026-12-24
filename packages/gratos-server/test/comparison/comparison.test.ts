// The engine's answers beside graphql-js's (docs/plan.html, "gqqql", G4 "Same answers"): the same
// GratosSchema and the same operations on both. The data, the errors' paths and codes, whether a
// request is refused, and each resolver's calls with their arguments are equal, except for the
// differences listed below. The weekly canary runs this file on the fork's newest version.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { getIntrospectionQuery, parseValue, print } from "graphql";
import type { GraphQLSchema } from "graphql";
import { describe, expect, it } from "vitest";

import { createServer, GqlError, withIncrementalDirectives } from "../../src/index.ts";
import type { GqlResult, GqlScalar, GratosSchema, IncrementalPayload } from "../../src/index.ts";
import { run } from "../support/engine.ts";
import { gate, gql, sleep } from "../support/http.ts";
import { makeSchema } from "../support/schema.ts";
import type { Resolvers } from "../support/schema.ts";
import { generateRequest, mockSchema } from "./generate.ts";
import { graphqlJsSchema, runGraphqlJs, runGraphqlJsIncrementally } from "./graphqlJs.ts";
import type { Request } from "./graphqlJs.ts";
import { documents, inputs, operationsSchema } from "./operations.ts";

const ROOT = join(import.meta.dirname, "../../../..");
const sdlOf = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/** Every kind of type, input and default. */
const WIDE = `
  scalar Money
  scalar Anything
  enum Color { RED GREEN BLUE }
  input Range { from: Int = 1 to: Int! color: Color = GREEN inner: Range tags: [String!] = ["a"] }
  input Choice @oneOf { id: ID name: String range: Range }
  interface Node { id: ID! }
  interface Named implements Node { id: ID! name(upper: Boolean = false): String }
  type User implements Named & Node {
    id: ID! name(upper: Boolean = false): String friends(first: Int = 2): [User!]! best: User!
    color: Color balance: Money pets: [Pet] scores: [[Int!]]
  }
  type Dog implements Node { id: ID! barks: Boolean! owner: User price(in: Money = 3): Money }
  type Cat { lives: Int! nap: Float owner: User! }
  union Pet = Dog | Cat
  type Query {
    node(id: ID!): Node named: Named! pet(choice: Choice): Pet pets(range: Range): [Pet!]!
    user(id: ID, color: Color! = RED): User users(ids: [ID!], ranges: [Range]): [User]
    echo(int: Int, float: Float, string: String, boolean: Boolean, money: Money, any: Anything): String
    total(amounts: [Money!]! = [1, 2]): Money! matrix(rows: [[Int]]): [[Int]]! any: Anything
  }
  type Mutation {
    create(input: Range!): User! rename(id: ID!, name: String): User remove(ids: [ID!]!): [ID]
    pay(amount: Money!): Money
  }`;

const MONEY: GqlScalar<unknown> = {
  serialize: (value) => {
    if (value === "refuse me") {
      throw new GqlError("cannot send it", { extensions: { code: "SERIALIZE" } });
    }
    return `$${String(value)}`;
  },
  parseValue: (value) => {
    if (typeof value === "object") {
      throw new GqlError("cannot read it", { extensions: { code: "PARSE" } });
    }
    return { cents: String(value) };
  },
};

const WIDE_EXTRA: Partial<GratosSchema> = {
  scalars: { Money: MONEY },
  resolveType: { Pet: (value) => String(isRecord(value) ? value["__typename"] : value) },
};

interface Outcome {
  /** Nothing executed: a syntax, validation or variable error. */
  readonly refused: boolean;
  /** As sent, its keys in order. */
  readonly data: string | undefined;
  readonly errors: ReadonlyArray<string>;
  readonly calls: ReadonlyArray<string>;
  /** The mutation's own fields in the order they ran, one more than once if they overlapped. */
  readonly mutations: ReadonlyArray<string>;
  /** Whether a failed non-null field nulled its parent. */
  readonly stopped: boolean;
}

interface SentError {
  readonly path?: ReadonlyArray<string | number> | undefined;
  readonly extensions?: { readonly code?: unknown } | undefined;
}

const errorLine = ({ path, extensions }: SentError): string =>
  `${JSON.stringify(path)} ${String(extensions?.code)}`;

const outcomeOf = (result: unknown, calls: ReadonlyArray<string>): Outcome => {
  const text = JSON.stringify(result);
  const sent: { data?: unknown; errors?: ReadonlyArray<SentError> } = JSON.parse(text);
  const refused = !("data" in sent);
  return {
    refused,
    data: refused ? undefined : JSON.stringify(sent.data),
    errors: refused ? [] : (sent.errors ?? []).map(errorLine).toSorted(),
    calls: calls.toSorted(),
    mutations: calls
      .flatMap((call) => (call.startsWith("/Mutation.") ? [call.split("/", 2)[1] ?? ""] : []))
      .filter((call, index, all) => call !== all[index - 1]),
    stopped: !refused && (sent.errors ?? []).some(({ path }) => !isPlaced(sent.data, path ?? [])),
  };
};

/** An object or a list. */
const isRecord = (value: unknown): value is Record<string | number, unknown> =>
  typeof value === "object" && value !== null;

/** Whether an error's own position is in the data: it is not once a non-null field nulled a parent. */
const isPlaced = (data: unknown, path: ReadonlyArray<string | number>): boolean => {
  let current = data;
  for (const key of path.slice(0, -1)) {
    if (!isRecord(current)) {
      return false;
    }
    current = current[key];
  }
  return isRecord(current);
};

/**
 * Compares them. Once a failed non-null field nulls its parent, nothing that is sent depends on the
 * rest of that parent: how much of it still runs, and whether its errors are reported beside the
 * first, is up to the engine.
 */
const expectSame = (ours: Outcome, js: Outcome, message: string): void => {
  expect({ refused: ours.refused, data: ours.data }, message).toEqual({
    refused: js.refused,
    data: js.data,
  });
  if (js.stopped) {
    expect(ours.stopped, message).toBe(true);
  } else {
    expect(ours.calls, message).toEqual(js.calls);
    expect(ours.mutations, message).toEqual(js.mutations);
    expect(ours.errors, message).toEqual(js.errors);
  }
};

/** Runs `request` on both, each on its own copy of the schema's resolvers. */
const outcomes = async (
  typeDefs: string,
  built: GraphQLSchema,
  seed: number,
  extra: Partial<GratosSchema>,
  request: Request,
) => {
  const js = mockSchema(typeDefs, built, seed, extra);
  const ours = mockSchema(typeDefs, built, seed, extra);
  const server = createServer({ schema: ours.schema });
  const send = () => gql(server, request.query, { variables: request.variables ?? {} });
  const { body: first } = await send();
  const calls = ours.calls.splice(0);
  // Again, now that the document is in the cache.
  const { body } = await send();
  expect(outcomeOf(first, calls)).toEqual(outcomeOf(body, ours.calls));
  const expected = await runGraphqlJs(graphqlJsSchema(js.schema), request);
  return { js: outcomeOf(expected, js.calls), ours: outcomeOf(body, ours.calls) };
};

/** A schema, the same for both, whose resolvers a seed gives. */
type Compared = readonly [name: string, typeDefs: string, extra: Partial<GratosSchema>];

const SCHEMAS: ReadonlyArray<Compared> = [
  ["every kind of type", WIDE, WIDE_EXTRA],
  [
    "the test app's schema",
    sdlOf("packages/gratos-server/test/app/src/generated/schema.graphql"),
    {},
  ],
  ["the orders example's schema", sdlOf("examples/orders/src/generated/schema.graphql"), {}],
  ["the docs site's schema", sdlOf("apps/docs/src/generated/schema.graphql"), {}],
];

/** More of them with `GRATOS_COMPARE=20000`, from another start with `GRATOS_COMPARE_FROM`. */
const COUNT = Number(process.env["GRATOS_COMPARE"] ?? 400);
const FROM = Number(process.env["GRATOS_COMPARE_FROM"] ?? 0);

describe("generated operations", () => {
  it.each(SCHEMAS)("%s", { timeout: 600_000 }, async (_name, typeDefs, extra) => {
    const built = graphqlJsSchema({ typeDefs, fields: {} });
    let executed = 0;
    let failed = 0;
    for (let seed = FROM; seed < FROM + COUNT; seed += 1) {
      const request = generateRequest(built, seed);
      const { js, ours } = await outcomes(typeDefs, built, seed, extra, request);
      expectSame(ours, js, `seed ${seed}: ${JSON.stringify(request)}`);
      executed += js.refused ? 0 : 1;
      failed += js.errors.length > 0 ? 1 : 0;
    }
    // The generator still makes operations of every sort.
    expect(executed).toBeGreaterThan(COUNT / 3);
    expect(executed).toBeLessThan(COUNT);
    expect(failed).toBeGreaterThan(COUNT / 20);
  });
});

describe("requests written by hand", () => {
  /** What the engine answers differently, on purpose or because gqqql does: all of it. */
  const DIFFERENT = new Map([
    // An ID from a number is written out in full, and has no negative zero.
    [
      `query ($v: ID) { id(v: $v) } {"v":1e+21}`,
      String.raw`{"id":"{\"v\":\"1000000000000000000000\"}"}`,
    ],
    // Refused before anything runs, where graphql-js answers `data: null`.
    ['query ($a: Boolean = true) { int @skip(if: $a) float } {"a":null}', undefined],
    ["{ id(v: -0) }", String.raw`{"id":"{\"v\":\"0\"}"}`],
  ]);

  it("are answered the same, but for the listed ones", async () => {
    const js = operationsSchema();
    const ours = operationsSchema();
    const built = graphqlJsSchema(js.schema);
    const server = createServer({ schema: ours.schema });
    const different = new Map<string, string | undefined>();
    let refused = 0;
    for (const request of [...inputs, ...documents]) {
      js.calls.length = 0;
      ours.calls.length = 0;
      const { query, variables } = request;
      const { body } = await gql(server, query, { variables: variables ?? {} });
      const answered = outcomeOf(body, ours.calls);
      const expected = outcomeOf(await runGraphqlJs(built, request), js.calls);
      refused += expected.refused ? 1 : 0;
      if (JSON.stringify(answered) !== JSON.stringify(expected)) {
        const written = variables === undefined ? "" : ` ${JSON.stringify(variables)}`;
        different.set(`${query}${written}`, answered.data);
      }
    }
    expect(different).toEqual(DIFFERENT);
    expect(refused).toBeGreaterThan(500);
  });

  it("a result's leaf values are strict: nothing is converted to the field's type", async () => {
    const samples: Readonly<Record<string, unknown>> = {
      '"5"': "5",
      "1": 1,
      "1.5": 1.5,
      true: true,
      "1n": 1n,
      "a Date": new Date(0),
      "a String object": Object("5"),
    };
    // What graphql-js sends for each value and the engine refuses, as an error of that field.
    const refusedByUs: Record<string, ReadonlyArray<string>> = {};
    for (const type of ["Int", "Float", "String", "Boolean", "ID"]) {
      const names: Array<string> = [];
      for (const [name, value] of Object.entries(samples)) {
        const schema = makeSchema(`type Query { a: ${type} }`, { Query: { a: () => value } });
        const js = outcomeOf(await runGraphqlJs(graphqlJsSchema(schema), { query: "{ a }" }), []);
        const ours = outcomeOf((await gql(createServer({ schema }), "{ a }")).body, []);
        if (ours.data !== js.data) {
          expect(ours).toMatchObject({ data: '{"a":null}', errors: ['["a"] undefined'] });
          names.push(name);
        }
      }
      refusedByUs[type] = names;
    }
    expect(refusedByUs).toEqual({
      Int: ['"5"', "true", "1n", "a Date", "a String object"],
      Float: ['"5"', "true", "1n", "a Date", "a String object"],
      String: ["1", "1.5", "true", "1n", "a Date", "a String object"],
      Boolean: ["1", "1.5", "1n", "a Date"],
      ID: ["a Date", "a String object"],
    });
  });
});

const BUILT_IN = new Set(
  "Int Float String Boolean ID skip include deprecated specifiedBy oneOf".split(" "),
);

/** An introspection result with every list in name order, and without what may differ (below). */
const comparable = (value: unknown, key = "", within = false): unknown => {
  if (Array.isArray(value)) {
    return value
      .map((each) => comparable(each, key, within))
      .toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  if (!isRecord(value)) {
    return key === "defaultValue" && typeof value === "string" ? print(parseValue(value)) : value;
  }
  const name = String(value["name"]);
  const builtIn = within || BUILT_IN.has(name) || name.startsWith("__");
  return Object.fromEntries(
    Object.entries(value)
      .filter(([member]) => !(builtIn && member === "description"))
      .filter(([member]) => !(name === "__DirectiveLocation" && member === "enumValues"))
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([member, each]) => [member, comparable(each, member, builtIn)]),
  );
};

describe("introspection", () => {
  // The differences: the built-in types and directives have no descriptions, __DirectiveLocation
  // lacks graphql-js's FRAGMENT_VARIABLE_DEFINITION, the lists have another order, and a default is
  // written as in the SDL, where graphql-js prints the value it made of it.
  it.each(SCHEMAS)("%s", async (_name, typeDefs) => {
    const schema = { typeDefs, fields: {} };
    const query = getIntrospectionQuery({
      specifiedByUrl: true,
      directiveIsRepeatable: true,
      schemaDescription: true,
      inputValueDeprecation: true,
      oneOf: true,
    });
    const js = await runGraphqlJs(graphqlJsSchema(schema), { query });
    const { body } = await gql(createServer({ schema }), query);
    expect(comparable(body)).toEqual(comparable(structuredClone(js)));
  });
});

/** What both engines give for an incremental operation. */
type IncrementalOutcome =
  | GqlResult
  | {
      readonly initialResult: IncrementalPayload;
      readonly subsequentResults: {
        readonly next: () => Promise<IteratorResult<IncrementalPayload, unknown>>;
      };
    };

/** Adds `patch` to `target`, whose objects and lists it shares positions with. */
const mergeInto = (target: Record<string, unknown>, patch: Record<string, unknown>): void => {
  for (const [key, value] of Object.entries(patch)) {
    const current = target[key];
    if (isRecord(current) && isRecord(value)) {
      mergeInto(current, value);
    } else {
      target[key] = value;
    }
  }
};

type Path = ReadonlyArray<string | number>;

interface Merged {
  readonly data: unknown;
  readonly errors: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<string>;
  /** The fragments that both failed and arrived: see "a fragment deferred twice" below. */
  readonly both: ReadonlyArray<string>;
  /** The data without what the fragments of `both` brought. */
  readonly rest: unknown;
  /** Every error's path, in the data or not. */
  readonly paths: ReadonlyArray<Path>;
  /** The errors that failed the fragments of `failed`. */
  readonly reasons: ReadonlyArray<SentError>;
}

/** A later payload's entry, with its whole path and the fragment or stream it is of. */
interface Entry {
  readonly path: Path;
  readonly line: string;
  readonly data?: unknown;
  readonly items?: unknown;
}

/** The initial data with every entry put in it. */
const withEntries = (initial: unknown, entries: ReadonlyArray<Entry>): unknown => {
  const data: unknown = structuredClone(initial);
  for (const { path, items, data: patch } of entries) {
    const target = path.reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), data);
    if (Array.isArray(target) && Array.isArray(items)) {
      target.push(...structuredClone(items));
    } else if (isRecord(target) && isRecord(patch)) {
      mergeInto(target, structuredClone(patch));
    } else {
      throw new Error(`nothing to add an entry to at ${JSON.stringify(path)}`);
    }
  }
  return data;
};

/** An incremental result as one: every later payload's entries put in the initial data. */
const merge = async (result: IncrementalOutcome): Promise<Merged> => {
  // Only those whose position is in the data: see `expectSame`.
  const placed = (errors: ReadonlyArray<SentError>, data: unknown): Array<string> =>
    errors
      .flatMap((error) => (isPlaced(data, error.path ?? []) ? [errorLine(error)] : []))
      .toSorted();
  if (!("initialResult" in result)) {
    const { data, errors } = structuredClone({ data: result.data, errors: result.errors });
    return {
      data,
      errors: placed(errors ?? [], data),
      failed: [],
      both: [],
      rest: data,
      paths: [],
      reasons: [],
    };
  }
  const { initialResult, subsequentResults } = result;
  const entries: Array<Entry> = [];
  const errors: Array<SentError> = [...(initialResult.errors ?? [])];
  const reasons: Array<SentError> = [];
  const failed = new Set<string>();
  const arrived = new Set<string>();
  const pending = new Map((initialResult.pending ?? []).map((entry) => [entry.id, entry]));
  for (let next = await subsequentResults.next(); next.done !== true;) {
    const payload: IncrementalPayload = next.value;
    for (const entry of payload.pending ?? []) {
      pending.set(entry.id, entry);
    }
    for (const entry of payload.incremental ?? []) {
      const { path = [], label } = pending.get(entry.id ?? "") ?? {};
      entries.push({
        ...entry,
        path: [...path, ...(entry.subPath ?? [])],
        line: `${JSON.stringify(path)} ${label}`,
      });
      errors.push(...(entry.errors ?? []));
    }
    for (const completed of payload.completed ?? []) {
      const { id } = completed;
      const entry = pending.get(id);
      (completed.errors === undefined ? arrived : failed).add(
        `${JSON.stringify(entry?.path)} ${entry?.label}`,
      );
      reasons.push(...(completed.errors ?? []));
      pending.delete(id);
    }
    next = await subsequentResults.next();
  }
  expect([...pending.keys()]).toEqual([]);
  const data = withEntries(initialResult.data, entries);
  const both = failed.intersection(arrived);
  return {
    data,
    errors: placed(errors, data),
    failed: [...failed].toSorted(),
    both: [...both],
    rest: withEntries(
      initialResult.data,
      entries.filter(({ line }) => !both.has(line)),
    ),
    paths: errors.map(({ path }) => path ?? []),
    reasons,
  };
};

/** `promise`, unless it takes more than five seconds: then something waits for ever. */
const inTime = async <T>(promise: PromiseLike<T> | T, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`no answer: ${message}`));
    }, 5000);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
};

/** Whether a failure's position is within an item of the list `outer` is about. */
const isWithin = (line: string, outer: string): boolean =>
  line.startsWith(`${outer.slice(0, outer.lastIndexOf("]"))},`);

/** The failed streams that are not within another one's items. */
const outerStreams = (failed: ReadonlyArray<string>): Array<string> => {
  const streams = failed.filter((line) => line.includes(" S"));
  return streams.filter((line) => !streams.some((outer) => isWithin(line, outer)));
};

/** A result without the lists whose stream failed: what their items still waited for may differ. */
const withoutStreams = ({ data, errors, failed }: Merged) => {
  const rest: unknown = structuredClone(data);
  for (const line of outerStreams(failed)) {
    const path: ReadonlyArray<string | number> = JSON.parse(
      line.slice(0, line.lastIndexOf("]") + 1),
    );
    const list = path.at(-1);
    const parent = path
      .slice(0, -1)
      .reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), rest);
    if (list !== undefined && isRecord(parent)) {
      delete parent[list];
    }
  }
  // Neither what failed within one, nor its items' errors.
  const outside = (lines: ReadonlyArray<string>): Array<string> =>
    lines.filter((line) => !outerStreams(failed).some((outer) => isWithin(line, outer)));
  return { data: rest, errors: outside(errors), failed: outside(failed) };
};

/** What two results have in common when they are the same. */
const sentParts = ({ data, errors, failed }: Merged) => ({ data, errors, failed });

/** Whether `path` is `at` or below it. */
const isBelow = (path: Path, at: Path): boolean =>
  at.every((key, index) => String(key) === String(path[index]));

/** Whether a result has a value for `path`, null included. */
const has = (data: unknown, path: Path): boolean => {
  const parent = path
    .slice(0, -1)
    .reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), data);
  return isRecord(parent) && Object.hasOwn(parent, String(path.at(-1)));
};

/**
 * Where our data differs from graphql-js's. Only what the fragments of `both` brought may: a null
 * for one of the errors that failed them there, and nothing when ours failed them too.
 */
const differences = (ours: Merged, js: Merged): Array<Path> => {
  const isMissing = ours.failed.some((line) => js.both.includes(line));
  const nulls = js.reasons.map(({ path }) => path ?? []);
  const compare = (ourPart: unknown, part: unknown, rest: unknown, at: Path): Array<Path> => {
    if (isRecord(ourPart) && isRecord(part)) {
      const others = isRecord(rest) ? rest : {};
      return [...new Set([...Object.keys(ourPart), ...Object.keys(part)])].flatMap((key) =>
        isMissing && !Object.hasOwn(ourPart, key) && !Object.hasOwn(others, key)
          ? []
          : compare(ourPart[key], part[key], others[key], [...at, key]),
      );
    }
    const isNulled =
      ourPart === null && rest === undefined && nulls.some((path) => isBelow(path, at));
    return ourPart === part || isNulled ? [] : [at];
  };
  return compare(ours.data, js.data, js.rest, []);
};

/** Ours beside a result in which graphql-js says of some fragments both that they failed and arrived. */
const expectOneOfBoth = (ours: Merged, js: Merged, message: string): void => {
  const others = ({ failed }: Merged): Array<string> =>
    failed.filter((line) => !js.both.includes(line));
  expect(others(ours), message).toEqual(others(js));
  const nulls = js.reasons.map(({ path }) => path ?? []);
  expect(differences(ours, js), message).toEqual([]);
  // One that arrived has the error that failed graphql-js's.
  const known = new Set(nulls.map((path) => JSON.stringify(path)));
  if (js.both.some((line) => !ours.failed.includes(line))) {
    expect(
      ours.paths.some((path) => known.has(JSON.stringify(path))),
      message,
    ).toBe(true);
  }
  // The other errors are the same, but for those of what ours does not have.
  const expected = new Set([...js.errors, ...js.reasons.map(errorLine)]);
  expect(
    ours.errors.filter((line) => !expected.has(line)),
    message,
  ).toEqual([]);
  const missing = js.errors.filter((line) => !ours.errors.includes(line));
  expect(
    missing.filter((line) => has(ours.data, JSON.parse(line.slice(0, line.lastIndexOf("]") + 1)))),
    message,
  ).toEqual([]);
};

/** Every payload of `query` on both, merged. */
const both = async (query: string, resolvers: Resolvers) => {
  const { typeDefs, fields } = withIncrementalDirectives(
    makeSchema(
      "type Item { id: ID later: ID must: Int! } type Query { items: [Item!] a: Int must: Int! }",
      resolvers,
    ),
  );
  const schema = { typeDefs, fields };
  const js = await merge(await runGraphqlJsIncrementally(graphqlJsSchema(schema), { query }));
  const result = await run(schema, query);
  if ("events" in result) {
    throw new Error("a query gave a subscription");
  }
  return {
    js,
    first: "initialResult" in result ? result.initialResult.data : result.data,
    ours: await merge(result),
  };
};

describe("generated operations with @defer and @stream", () => {
  it.each(SCHEMAS)("%s", { timeout: 600_000 }, async (_name, sdl, extra) => {
    const { typeDefs } = withIncrementalDirectives({ typeDefs: sdl, fields: {} });
    const built = graphqlJsSchema({ typeDefs, fields: {} });
    let incremental = 0;
    for (let seed = FROM; seed < FROM + COUNT; seed += 1) {
      const request = generateRequest(built, seed, true);
      const message = `seed ${seed}: ${JSON.stringify(request)}`;
      const js = mockSchema(typeDefs, built, seed, extra);
      const expected = await inTime(
        runGraphqlJsIncrementally(graphqlJsSchema(js.schema), request),
        `graphql-js, ${message}`,
      );
      if (!("initialResult" in expected)) {
        continue;
      }
      incremental += 1;
      // What graphql-js has not called for its first payload waits until the engine has sent its own.
      const first = new Set(js.calls);
      const sent = gate();
      const ours = mockSchema(typeDefs, built, seed, extra, (call) =>
        first.has(call) ? undefined : sent.promise,
      );
      const result = await inTime(
        run(ours.schema, request.query, { variables: request.variables ?? {} }),
        `the first payload, ${message}`,
      );
      if ("events" in result) {
        throw new Error("a query gave a subscription");
      }
      sent.resolve();
      const merged = await inTime(merge(expected), `graphql-js, ${message}`);
      const answered = await inTime(merge(result), message);
      expect(answered.both, message).toEqual([]);
      if (merged.failed.some((line) => line.includes(" S"))) {
        // What a failed stream's items still deferred or streamed is dropped with it (below).
        expect(withoutStreams(answered), message).toEqual(withoutStreams(merged));
      } else if (merged.both.length > 0) {
        expectOneOfBoth(answered, merged, message);
      } else {
        expect(sentParts(answered), message).toEqual(sentParts(merged));
      }
    }
    expect(incremental).toBeGreaterThan(COUNT / 4);
  });
});

describe("incremental delivery that differs", () => {
  it("a stream that fails drops what its items still deferred", async () => {
    const { js, ours } = await both(
      '{ items @stream(label: "S1") { id ... @defer(label: "D1") { later } } }',
      {
        Query: {
          items: () => [{ id: "1" }, Promise.reject(new Error("failed"))],
        },
        Item: { later: () => sleep(5).then(() => "late") },
      },
    );
    expect(js).toMatchObject({
      data: { items: [{ id: "1", later: "late" }] },
      errors: [],
      failed: ['["items"] S1'],
    });
    expect(ours).toMatchObject({
      data: { items: [{ id: "1" }] },
      errors: [],
      failed: ['["items"] S1'],
    });
  });

  it("a fragment deferred twice is one fragment, which fails or arrives", async () => {
    const { js, ours } = await both(
      `{ ...F @defer(label: "outer") ...F }
       fragment F on Query { ... @defer(label: "inner") { a ...G } }
       fragment G on Query { must }`,
      { Query: { a: () => 1, must: () => null } },
    );
    // graphql-js reads G for the first only: it says that "inner" failed, and that it arrived.
    expect(js).toMatchObject({ data: { a: 1 }, both: ["[] inner"], failed: ["[] inner"] });
    expect(ours).toMatchObject({ data: {}, both: [], failed: ["[] inner"] });
  });

  it("a fragment deferred twice arrives when what failed in it can be null", async () => {
    const { js, ours } = await both(
      `{ healthy: a ...F @defer(label: "outer") ...F }
       fragment F on Query { ... @defer(label: "inner") { items { later ...G } } }
       fragment G on Item { must }`,
      {
        Query: { a: () => 1, items: () => [{ id: "1" }] },
        Item: { must: () => null, later: () => "late" },
      },
    );
    expect(js).toMatchObject({ both: ["[] inner"], data: { items: [{ later: "late" }] } });
    expect(ours).toMatchObject({ both: [], failed: [], data: { healthy: 1, items: null } });
    expect(ours.paths).toEqual([["items", 0, "must"]]);
    expectOneOfBoth(ours, js, "as compared above");
    // Nothing else may differ with it.
    const unlike: ReadonlyArray<Partial<Merged>> = [
      { data: { healthy: null, items: null }, paths: [...ours.paths, ["healthy"]] },
      { data: { items: null } },
      { data: null },
      { data: { healthy: 1 } },
      { data: js.data, paths: [] },
      { data: { items: null }, failed: js.both },
      { errors: ['["healthy"] undefined'] },
      { failed: ["[] outer"] },
    ];
    expectOneOfBoth({ ...ours, data: { healthy: 1 }, failed: js.both }, js, "failed, as in js");
    for (const part of unlike) {
      expect(() => {
        expectOneOfBoth({ ...ours, ...part }, js, "unlike");
      }).toThrow("unlike");
    }
  });

  it("a list that a deferred fragment also selects arrives whole, not streamed", async () => {
    const { js, first, ours } = await both(
      '{ ...F @defer(label: "D1") ...F } fragment F on Query { items @stream(label: "S1") { id } a }',
      { Query: { items: () => [{ id: "1" }, { id: "2" }], a: () => 1 } },
    );
    expect(first).toEqual({ items: [{ id: "1" }, { id: "2" }], a: 1 });
    expect(ours).toEqual(js);
  });
});
