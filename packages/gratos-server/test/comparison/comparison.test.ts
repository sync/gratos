// The engine's answers beside graphql-js's (docs/plan.html, "gqqql", G4 "Same answers"): the same
// GratosSchema and the same operations on both. The data, the errors' paths and codes, whether a
// request is refused, and each resolver's calls with their arguments are equal, except for the
// differences listed below. The weekly canary runs this file on gqqql's newest version.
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
import { reachIn } from "./reach.ts";
import type { Path, Reach } from "./reach.ts";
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
    ["{ id(v: -0) }", String.raw`{"id":"{\"v\":\"0\"}"}`],
    // A null condition is false: graphql-js fails the fields beside it.
    [
      'query ($a: Boolean = true) { int @skip(if: $a) float } {"a":null}',
      '{"int":"{}","float":"{}"}',
    ],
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

interface Merged {
  readonly data: unknown;
  /** The first payload's, or all of it. */
  readonly initial: unknown;
  readonly errors: ReadonlyArray<string>;
  /** The fragments and streams that failed. */
  readonly failed: ReadonlyArray<string>;
  /** The path of each error that made something null, and not of those that failed a fragment. */
  readonly paths: ReadonlyArray<Path>;
  /** The path of each error that failed a fragment or stream. */
  readonly reasons: ReadonlyArray<Path>;
}

/** A later payload's entry, with its whole path. */
interface Entry {
  readonly path: Path;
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
    const paths = (errors ?? []).map(({ path }) => path ?? []);
    return {
      data,
      initial: data,
      errors: placed(errors ?? [], data),
      failed: [],
      paths,
      reasons: [],
    };
  }
  const { initialResult, subsequentResults } = result;
  const entries: Array<Entry> = [];
  const errors: Array<SentError> = [...(initialResult.errors ?? [])];
  const failed = new Set<string>();
  const reasons: Array<Path> = [];
  const pending = new Map((initialResult.pending ?? []).map((entry) => [entry.id, entry]));
  for (let next = await subsequentResults.next(); next.done !== true;) {
    const payload: IncrementalPayload = next.value;
    for (const entry of payload.pending ?? []) {
      pending.set(entry.id, entry);
    }
    for (const entry of payload.incremental ?? []) {
      const { path = [] } = pending.get(entry.id ?? "") ?? {};
      entries.push({ ...entry, path: [...path, ...(entry.subPath ?? [])] });
      errors.push(...(entry.errors ?? []));
    }
    for (const completed of payload.completed ?? []) {
      const { id } = completed;
      const entry = pending.get(id);
      if (completed.errors !== undefined) {
        // One without a path says that a failure beside it ended it: it reached nothing itself.
        reasons.push(...completed.errors.flatMap(({ path }) => (path === undefined ? [] : [path])));
        failed.add(`${JSON.stringify(entry?.path)} ${entry?.label}`);
      }
      pending.delete(id);
    }
    next = await subsequentResults.next();
  }
  expect([...pending.keys()]).toEqual([]);
  const data = withEntries(initialResult.data, entries);
  return {
    data,
    initial: initialResult.data,
    errors: placed(errors, data),
    failed: [...failed].toSorted(),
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

/** What two results have in common when they are the same. */
const sentParts = ({ data, errors, failed }: Merged) => ({ data, errors, failed });

/** Whether `path` is `at` or below it. */
const isBelow = (path: Path, at: Path): boolean =>
  at.every((key, index) => String(key) === String(path[index]));

/** The path that an error's or a failed fragment's line starts with. */
const pathOf = (line: string): Path => {
  const path: Path = JSON.parse(line.slice(0, line.lastIndexOf("]") + 1));
  return path;
};

/** The value at `path`, or undefined. */
const valueAt = (data: unknown, path: Path): unknown =>
  path.reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), data);

/**
 * Where a result with a failed fragment or stream contradicts graphql-js's. How much of the others
 * still arrives differs ("incremental delivery that differs", below). Ours may lack what one of its
 * failures reached (`reach`), at or below a fragment or stream that it reports as failed, but never
 * what graphql-js has in its first payload, which nothing defers. graphql-js may lack anything of a fragment that failed. Either has null only where one of
 * its own errors says so, and a field that is null in both has the same error in both.
 */
const contradictions = (ours: Merged, js: Merged, reach: Reach): Array<Path | string> => {
  const lost = { ours: ours.reasons.map(reach), js: js.failed.map(pathOf) };
  const explains = ({ paths }: Merged, at: Path): boolean =>
    paths.some((path) => isBelow(path, at));
  const compare = (ourPart: unknown, part: unknown, initial: unknown, at: Path): Array<Path> => {
    if (isRecord(ourPart) && isRecord(part)) {
      const first = isRecord(initial) ? initial : {};
      return [...new Set([...Object.keys(ourPart), ...Object.keys(part)])].flatMap((key) => {
        const lacking = Object.hasOwn(ourPart, key)
          ? Object.hasOwn(part, key)
            ? undefined
            : "js"
          : "ours";
        const here = [...at, key];
        if (lacking === undefined) {
          return compare(ourPart[key], part[key], first[key], here);
        }
        const isDue = lacking === "ours" && Object.hasOwn(first, key);
        const isLost =
          lost[lacking].some((path) => isBelow(here, path)) &&
          (lacking === "js" || ours.failed.some((line) => isBelow(here, pathOf(line))));
        return isLost && !isDue ? [] : [here];
      });
    }
    const isNulled =
      (ourPart === null && explains(ours, at)) || (part === null && explains(js, at));
    return ourPart === part || isNulled ? [] : [at];
  };
  const lacksError = (from: Merged, other: Merged): Array<string> =>
    from.errors.filter((line) => {
      return valueAt(other.data, pathOf(line)) === null && !other.errors.includes(line);
    });
  return [
    ...compare(ours.data, js.data, js.initial, []),
    ...lacksError(js, ours),
    ...lacksError(ours, js),
  ];
};

/** Every payload of `query` on both, merged. */
const both = async (query: string, resolvers: Resolvers) => {
  const { typeDefs, fields } = withIncrementalDirectives(
    makeSchema(
      "type Item { id: ID later: ID must: Int! } type Query { items: [Item!] one: Item two: Item a: Int slow: Int must: Int! }",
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
    reach: reachIn(graphqlJsSchema(schema), query),
  };
};

/** How long a call that graphql-js defers waits for our first payload, which may need it (below). */
const HELD_MS = 5;

describe("generated operations with @defer and @stream", () => {
  it.each(SCHEMAS)("%s", { timeout: 600_000 }, async (_name, sdl, extra) => {
    const { typeDefs } = withIncrementalDirectives({ typeDefs: sdl, fields: {} });
    const built = graphqlJsSchema({ typeDefs, fields: {} });
    let incremental = 0;
    let deferred = 0;
    let same = 0;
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
      let isLate = false;
      const ours = mockSchema(typeDefs, built, seed, extra, (call) =>
        first.has(call)
          ? undefined
          : Promise.race([
              sent.promise,
              sleep(HELD_MS).then(() => {
                isLate = true;
              }),
            ]),
      );
      const result = await inTime(
        run(ours.schema, request.query, { variables: request.variables ?? {} }),
        `the first payload, ${message}`,
      );
      if ("events" in result) {
        throw new Error("a query gave a subscription");
      }
      deferred += isLate ? 0 : 1;
      sent.resolve();
      const merged = await inTime(merge(expected), `graphql-js, ${message}`);
      const answered = await inTime(merge(result), message);
      const hasFailure = merged.failed.length > 0 || merged.paths.length > 0;
      if (!hasFailure || (merged.failed.length === 0 && answered.failed.length === 0)) {
        same += 1;
        expect(sentParts(answered), message).toEqual(sentParts(merged));
      } else {
        const reach = reachIn(built, request.query);
        expect(contradictions(answered, merged, reach), message).toEqual([]);
        expect(answered.failed.length + answered.paths.length, message).toBeGreaterThan(0);
      }
    }
    expect(incremental).toBeGreaterThan(COUNT / 4);
    // Most of them have nothing that failed, and a first payload that waits for no deferred call.
    expect(same).toBeGreaterThan(incremental / 2);
    expect(deferred).toBeGreaterThan(incremental / 2);
  });
});

const failLater = async () => {
  await sleep(5);
  throw new Error("failed");
};

describe("incremental delivery that differs", () => {
  it("a stream that fails ends what its items still deferred, once announced", async () => {
    const { ours } = await both(
      '{ items @stream(initialCount: 1, label: "S1") { id ... @defer(label: "D1") { later } } }',
      {
        Query: {
          items: () => [{ id: "1" }, failLater()],
        },
        Item: { later: () => sleep(100).then(() => "late") },
      },
    );
    expect(ours).toMatchObject({
      data: { items: [{ id: "1" }] },
      failed: ['["items",0] D1', '["items"] S1'],
    });
  });

  it("a stream that fails with an item drops what that item defers, never announced", async () => {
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

  it("a non-null field that fails ends the unfinished fragments and streams beside it", async () => {
    const { js, ours, reach } = await both(
      `{ a ... @defer(label: "D1") { must } ... @defer(label: "D2") { later: slow }
         items @stream(initialCount: 1, label: "S1") { id } }`,
      {
        Query: {
          a: () => 1,
          must: () => null,
          slow: () => sleep(5).then(() => 2),
          items: () => [{ id: "1" }, sleep(5).then(() => ({ id: "2" }))],
        },
      },
    );
    expect(js).toMatchObject({
      data: { a: 1, later: 2, items: [{ id: "1" }, { id: "2" }] },
      failed: ["[] D1"],
    });
    // They complete without their data, and with an error that says so.
    expect(ours).toMatchObject({
      data: { a: 1, items: [{ id: "1" }] },
      failed: ['["items"] S1', "[] D1", "[] D2"],
    });
    expect(ours.data).not.toHaveProperty("later");
    expect(contradictions(ours, js, reach)).toEqual([]);
    // What a failure does not explain is still a contradiction.
    for (const data of [
      null,
      {},
      { a: 2 },
      { a: null },
      { a: 1 },
      { a: 1, items: [{}] },
      { a: 1, items: [{ id: "2" }] },
    ]) {
      expect(contradictions({ ...ours, data }, js, reach)).not.toEqual([]);
    }
    expect(contradictions({ ...ours, data: {}, reasons: [] }, js, reach)).not.toEqual([]);
  });

  it("a failure in one nullable object ends nothing in another", async () => {
    const { js, ours, reach } = await both(
      `{ one { id ... @defer(label: "D1") { must } ... @defer(label: "D2") { later } }
         two { id ... @defer(label: "D3") { later } } }`,
      {
        Query: { one: () => ({ id: "1" }), two: () => ({ id: "2" }) },
        Item: { must: () => null, later: () => sleep(5).then(() => "late") },
      },
    );
    expect(js.data).toEqual({ one: { id: "1", later: "late" }, two: { id: "2", later: "late" } });
    expect(ours.data).toEqual({ one: { id: "1" }, two: { id: "2", later: "late" } });
    expect(js.failed).toEqual(['["one"] D1']);
    expect(ours.failed).toEqual(['["one"] D1', '["one"] D2']);
    expect(contradictions(ours, js, reach)).toEqual([]);
    // Without a failure to show for it, what it lacks is a contradiction.
    expect(contradictions({ ...ours, failed: [] }, js, reach)).toEqual([["one", "later"]]);
    const lost = { ...ours, data: { one: { id: "1" }, two: { id: "2" } } };
    expect(contradictions(lost, js, reach)).toEqual([["two", "later"]]);
  });

  it("a failed fragment does not hide a lost error", async () => {
    const { js, ours, reach } = await both('{ a ... @defer(label: "D1") { must } }', {
      Query: { a: () => Promise.reject(new Error("failed")), must: () => null },
    });
    expect(contradictions(ours, js, reach)).toEqual([]);
    expect(contradictions({ ...ours, errors: [] }, js, reach)).toEqual(js.errors);
  });

  it("an object that two fragments select arrives at once, when all of it is ready", async () => {
    const release = gate();
    const { typeDefs, fields } = withIncrementalDirectives(
      makeSchema("type Item { fast: Int slow: Int } type Query { one: Item }", {
        Query: { one: () => ({}) },
        Item: { fast: () => 1, slow: () => release.promise.then(() => 2) },
      }),
    );
    const result = await run(
      { typeDefs, fields },
      '{ ... @defer(label: "D1") { one { fast } } ... @defer(label: "D2") { one { slow } } }',
    );
    if (!("initialResult" in result)) {
      throw new Error("not incremental");
    }
    const next = result.subsequentResults.next();
    expect(await Promise.race([next, sleep(20).then(() => "waiting")])).toBe("waiting");
    release.resolve();
    expect(await next).toMatchObject({
      value: { incremental: [{ data: { one: { fast: 1, slow: 2 } } }] },
    });
  });

  it("many fragments that overlap are all deferred", async () => {
    const fragments = Array.from(
      { length: 64 },
      (_, index) => `... @defer(label: "D${index}") { a a${index}: slow }`,
    );
    const { js, first, ours } = await both(`{ a ${fragments.join(" ")} }`, {
      Query: { a: () => 1, slow: () => 2 },
    });
    expect(first).toEqual({ a: 1 });
    expect(sentParts(ours)).toEqual(sentParts(js));
  });

  it("a fragment whose nested one repeats a field outside both is not deferred", async () => {
    const { js, first, ours } = await both(
      '{ a ... @defer(label: "D1") { slow ... @defer(label: "D2") { a later: slow } } }',
      { Query: { a: () => 1, slow: () => sleep(5).then(() => 2) } },
    );
    expect(first).toEqual({ a: 1, slow: 2, later: 2 });
    expect(sentParts(ours)).toEqual(sentParts(js));
    // One that repeats the outer fragment's own field is.
    const again = await both(
      '{ a ... @defer(label: "D1") { slow ... @defer(label: "D2") { slow later: slow } } }',
      { Query: { a: () => 1, slow: () => 2 } },
    );
    expect(again.first).toEqual({ a: 1 });
    expect(sentParts(again.ours)).toEqual(sentParts(again.js));
  });

  it("a stream's later items wait for a slow fragment beside it", async () => {
    const release = gate();
    const { typeDefs, fields } = withIncrementalDirectives(
      makeSchema("type Query { items: [Int] slow: Int }", {
        Query: { items: () => [1, 2], slow: () => release.promise.then(() => 3) },
      }),
    );
    const result = await run(
      { typeDefs, fields },
      '{ items @stream(initialCount: 1, label: "S1") ... @defer(label: "D1") { slow } }',
    );
    if (!("initialResult" in result)) {
      throw new Error("not incremental");
    }
    expect(result.initialResult.data).toEqual({ items: [1] });
    const next = result.subsequentResults.next();
    expect(await Promise.race([next, sleep(20).then(() => "waiting")])).toBe("waiting");
    release.resolve();
    expect(await next).toMatchObject({ value: { incremental: [{ data: { slow: 3 } }] } });
    expect(await result.subsequentResults.next()).toMatchObject({
      value: { incremental: [{ items: [2] }] },
    });
  });

  it("a list that a deferred fragment also selects arrives whole, not streamed", async () => {
    const { js, first, ours } = await both(
      '{ ...F @defer(label: "D1") ...F } fragment F on Query { items @stream(label: "S1") { id } a }',
      { Query: { items: () => [{ id: "1" }, { id: "2" }], a: () => 1 } },
    );
    expect(first).toEqual({ items: [{ id: "1" }, { id: "2" }], a: 1 });
    expect(sentParts(ours)).toEqual(sentParts(js));
  });
});
