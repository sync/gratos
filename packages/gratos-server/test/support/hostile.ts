// One hostile request, in a process of its own (test/hostile.test.ts):
//   node --max-old-space-size=256 test/support/hostile.ts <gratos|graphql-js> <case>
// prints how it was answered, as JSON.
import { createServer, incremental, signalOf, withIncrementalDirectives } from "../../src/index.ts";
import type { GratosSchema } from "../../src/index.ts";
import {
  graphqlJsSchema,
  runGraphqlJs,
  runGraphqlJsIncrementally,
} from "../comparison/graphqlJs.ts";
import type { Request, Variables } from "../comparison/graphqlJs.ts";
import { flush, gate, gql, post, sleep } from "./http.ts";
import { makeSchema } from "./schema.ts";

const SDL = `
  scalar Anything
  input Range { from: Int inner: Range ranges: [Range!] }
  interface Named { name: String }
  type Node implements Named { id: ID! name: String self: Node none: Node nodes: [Node!] range(in: Range): Int }
  input Choice @oneOf { x: Int y: Int }
  type Query { a: Int choose(one: Choice): Int node: Node any(v: Anything): Int range(in: Range): Int list(of: [Int]): Int }
  type Mutation { a: Int node: Node }
`;

const parsed = (json: string): Variables => {
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- each case has its own.
  const variables: Variables = JSON.parse(json);
  return variables;
};

const times = (count: number, part: (index: number) => string): string =>
  Array.from({ length: count }, (_, index) => part(index)).join(" ");

const nested = (count: number, open: string, middle: string, close: string): string =>
  open.repeat(count) + middle + close.repeat(count);

/** Fragments that each spread the next twice: 2^count selections, in `count` definitions. */
const tree = (count: number, field: string, aliases: readonly [string, string]): string =>
  `{ node { ...F0 } } ${times(
    count,
    (index) =>
      `fragment F${index} on Node { ${aliases[0]}${field} { ...F${index + 1} } ${aliases[1]}${field} { ...F${index + 1} } }`,
  )} fragment F${count} on Node { id }`;

const chain = (count: number, body = ""): string =>
  `${times(count, (index) => `fragment F${index} on Node { ${body} ...F${index + 1} }`)} fragment F${count} on Node { id }`;

const INTROSPECTION = nested(100, "fields { type { ", "name", " } }");

/** Each is at most 10,000 tokens (the server's default) and 1 MiB. */
export const CASES: Readonly<Record<string, () => Request>> = {
  "nested fields": () => ({ query: `{ node { ${nested(3300, "self { ", "id", " }")} } }` }),
  "nested inline fragments": () => ({ query: nested(3300, "{ ... ", "{ a }", "}") }),
  "a nested list literal": () => ({ query: `{ any(v: ${nested(4900, "[", "", "]")}) }` }),
  "a nested object literal": () => ({
    query: `{ range(in: ${nested(2400, "{inner: ", "{}", "}")}) }`,
  }),
  "a nested variable type": () => ({ query: `query ($v: ${nested(4900, "[", "Int", "]")}) { a }` }),
  "nested input objects in a variable": () => {
    const variables = parsed(`{"v":${nested(80_000, '{"inner":', "{}", "}")}}`);
    return { query: "query ($v: Range) { range(in: $v) }", variables };
  },
  "nested lists in a custom scalar's variable": () => ({
    query: "query ($v: Anything) { any(v: $v) }",
    variables: parsed(`{"v":${nested(400_000, "[", "", "]")}}`),
  }),
  "a long list variable, all wrong": () => ({
    query: "query ($v: [Int]) { list(of: $v) }",
    variables: { v: Array.from({ length: 200_000 }, () => "no") },
  }),
  "an integer of 900,000 digits": () => ({ query: `{ any(v: ${"9".repeat(900_000)}) }` }),
  "a block string of 300,000 lines": () => ({
    query: `{ any(v: """${" \n".repeat(300_000)}""") }`,
  }),
  "700,000 ignored characters": () => ({ query: `{ a ${"#\n,".repeat(240_000)} }` }),
  aliases: () => ({ query: `{ ${times(3300, (index) => `a${index}: a`)} }` }),
  "aliases of an object": () => ({
    query: `{ ${times(1600, (index) => `a${index}: node { id }`)} }`,
  }),
  "a repeated field": () => ({ query: `{ ${times(9900, () => "a")} }` }),
  "a repeated object": () => ({ query: `{ ${times(2400, () => "node { id }")} }` }),
  "a repeated nested object": () => ({
    query: `{ ${times(100, () => nested(30, "node { ", "id", " }").replaceAll("{ node", "{ self"))} }`,
  }),
  "a repeated field with other arguments": () => ({
    query: `{ node { ${times(950, (index) => `range(in: {from: ${index}})`)} } }`,
  }),
  "a repeated object that conflicts deep down": () => ({
    query: `{ ${times(600, (index) => `node { self { self { x: ${index % 2 === 0 ? "id" : "name"} } } }`)} }`,
  }),
  "a repeated unknown directive": () => ({ query: `{ a ${times(4900, () => "@no")} }` }),
  "a repeated @skip": () => ({ query: `{ a ${times(1400, () => "@skip(if: false)")} }` }),
  "a @skip on each field": () => ({
    query: `query ($v: Boolean = false) { ${times(800, (index) => `a${index}: a @skip(if: $v)`)} }`,
  }),
  "unknown fields": () => ({ query: `{ ${times(9900, (index) => `no${index}`)} }` }),
  "unknown types": () => ({ query: `{ ${times(1600, (index) => `... on No${index} { a }`)} }` }),
  "unused variables": () => ({
    query: `query (${times(2400, (index) => `$v${index}: Int`)}) { a }`,
  }),
  "a fragment cycle of one": () => ({ query: "{ node { ...A } } fragment A on Node { ...A }" }),
  "a fragment cycle through a field": () => ({
    query: "{ node { ...A } } fragment A on Node { self { ...A } }",
  }),
  "a long fragment cycle": () => ({
    query: `{ node { ...F0 } } ${chain(1200)} `.replace("on Node { id }", "on Node { ...F0 }"),
  }),
  "every fragment spreads every other": () => ({
    query: `{ node { ...F0 } } ${times(
      55,
      (index) => `fragment F${index} on Node { ${times(55, (other) => `...F${other}`)} }`,
    )}`,
  }),
  "every introspection fragment spreads every other": () => ({
    query: `{ __type(name: "Node") { ...F0 } } ${times(
      55,
      (index) => `fragment F${index} on __Type { ${times(55, (other) => `...F${other}`)} }`,
    )}`,
  }),
  "many operations over many @oneOf variables": () => ({
    query: `${times(400, (index) => `query Q${index}($v: Int = 1) { ...F }`)} fragment F on Query { ${times(
      200,
      (index) => `c${index}: choose(one: {x: $v})`,
    )} }`,
  }),
  "a fragment chain": () => ({ query: `{ node { ...F0 } } ${chain(1200)}` }),
  "a chain of fragments within fields": () => ({
    query: `{ node { ...F0 } } ${times(
      200,
      (index) => `fragment F${index} on Node { self { ...F${index + 1} } }`,
    )} fragment F200 on Node { id }`,
  }),
  "every fragment spreads the later ones": () => ({
    query: `{ node { ...F0 } } ${times(
      75,
      (index) =>
        `fragment F${index} on Node { id ${times(75 - index, (next) => `...F${index + next + 1}`)} }`,
    )} fragment F75 on Node { id }`,
  }),
  "many operations over a fragment chain": () => ({
    query: `${times(900, (index) => `query Q${index} { node { ...F0 } }`)} ${chain(200)}`,
  }),
  "many mutations over a fragment chain": () => ({
    query: `${times(900, (index) => `mutation Q${index} { node { ...F0 } }`)} ${chain(200)}`,
  }),
  "variables used through a fragment chain": () => ({
    query: `query (${times(500, (index) => `$v${index}: Int`)}) { node { ...F0 } } ${chain(
      300,
      "range(in: {from: $v1})",
    )}`,
  }),
  "a tree of fragments with one response name": () => ({ query: tree(300, "self", ["", ""]) }),
  "a tree of aliased fragments with no data": () => ({ query: tree(300, "none", ["l: ", "r: "]) }),
  "deep introspection": () => ({ query: `{ __schema { types { ${INTROSPECTION} } } }` }),
  "deep introspection through fragments": () => ({
    query: `{ __schema { types { ...F0 } } } ${times(
      200,
      (index) => `fragment F${index} on __Type { fields { type { ...F${index + 1} } } }`,
    )} fragment F200 on __Type { name }`,
  }),
  "nested ofType": () => ({
    query: `{ __schema { types { ${nested(80, "ofType { ", "name", " }")} } } }`,
  }),
  "aliased introspection": () => ({
    query: `{ ${times(700, (index) => `s${index}: __schema { types { name fields { name } } }`)} }`,
  }),
  "many introspections of one fragment": () => ({
    query: `{ ${times(500, (index) => `t${index}: __type(name: "Node") { ...F }`)} }
      fragment F on __Type { ${times(900, (index) => `f${index}: name`)} }`,
  }),
  "deferred fragments": () => ({
    query: `{ node { ${times(700, (index) => `... @defer(label: "l${index}") { x${index}: id }`)} } }`,
  }),
  "deferred fragments of one field": () => ({
    query: `{ node { ${times(700, (index) => `... @defer(label: "l${index}") { id }`)} } }`,
  }),
  "nested deferred fragments": () => ({
    query: `{ node { ${nested(80, "... @defer { self { ", "id", " } }")} } }`,
  }),
  "a spread deferred again and again": () => ({
    query: `{ node { ...F0 } } ${times(
      60,
      (index) =>
        `fragment F${index} on Node { l: self { ...F${index + 1} @defer } r: none { ...F${index + 1} @defer } }`,
    )} fragment F60 on Node { id }`,
  }),
  streams: () => ({
    query: `{ node { ${times(700, (index) => `n${index}: nodes @stream(initialCount: 0) { id }`)} } }`,
  }),
};

const node = { id: "1", name: "n", none: null, range: 1 };
const resolvers = {
  Query: { a: () => 1, node: () => node, any: () => 1, range: () => 1, list: () => 1 },
  Mutation: { a: () => 1, node: () => node },
  Node: { self: () => node, nodes: () => [node, node] },
};

const INCREMENTAL = new Set([
  "deferred fragments",
  "deferred fragments of one field",
  "nested deferred fragments",
  "a spread deferred again and again",
  "streams",
]);

const schemaOf = (name: string): GratosSchema => {
  const schema = makeSchema(SDL, resolvers);
  if (!INCREMENTAL.has(name)) {
    return schema;
  }
  return withIncrementalDirectives({ typeDefs: schema.typeDefs, fields: schema.fields });
};

export interface HostileAnswer {
  /** Of the main thread's CPU time: how long the server can answer nobody else. */
  readonly ms: number;
  /** Nothing executed. */
  readonly refused: boolean;
  readonly error: string | undefined;
}

/** The CPU time of this thread. A busy computer hardly changes it, unlike the time that passes. */
const cpuMs = (): number => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

const main = async (engine: string, name: string): Promise<HostileAnswer> => {
  const exponential = /^exponential (\d+)$/.exec(name);
  const request =
    exponential === null
      ? CASES[name]?.()
      : { query: tree(Number(exponential[1]), "self", ["l: ", "r: "]) };
  if (request === undefined) {
    throw new Error(`no case ${name}`);
  }
  const schema = schemaOf(name);
  const deferred = INCREMENTAL.has(name);
  if (engine === "graphql-js") {
    const built = graphqlJsSchema(schema);
    const start = cpuMs();
    if (deferred) {
      const result = await runGraphqlJsIncrementally(built, request);
      if ("initialResult" in result) {
        let bytes = JSON.stringify(result.initialResult).length;
        for await (const payload of result.subsequentResults) {
          bytes += JSON.stringify(payload).length;
        }
        return { ms: cpuMs() - start, refused: bytes === 0, error: undefined };
      }
      // Or it defers nothing: past a number of deferred fragments of one field, all comes at once.
      return {
        ms: cpuMs() - start,
        refused: !("data" in result),
        error: result.errors?.[0]?.message,
      };
    }
    const result = await runGraphqlJs(built, request);
    JSON.stringify(result);
    return {
      ms: cpuMs() - start,
      refused: !("data" in result),
      error: result.errors?.[0]?.message,
    };
  }
  const server = createServer({
    schema,
    plugins: deferred ? [incremental()] : [],
    // The cases test the engine: maxQueryLength's default refuses several before they reach it.
    maxQueryLength: Infinity,
  });
  const start = cpuMs();
  if (deferred) {
    const response = await server.handle(
      post(request, { accept: "multipart/mixed, application/json" }),
    );
    const text = await response.text();
    return {
      ms: cpuMs() - start,
      refused: !text.includes('"data"'),
      error: text.includes('"data"') ? undefined : text.slice(0, 200),
    };
  }
  const { body } = await gql(server, request.query, { variables: request.variables ?? {} });
  return {
    ms: cpuMs() - start,
    refused: body === null || !("data" in body),
    error: body?.errors?.[0]?.message,
  };
};

/** What a client that leaves a source which hangs in `where` sees. */
export interface HangAnswer {
  /** From the client's leaving until its read ends and the request's signal aborts. */
  readonly ms: number;
  /** Whether the body's cancel ended before the source's cleanup did, and after. */
  readonly endedBefore: boolean;
  readonly endedAfter: boolean;
  readonly returns: number;
}

const hang = async (where: string): Promise<HangAnswer> => {
  const cleanup = gate<IteratorResult<unknown>>();
  let pulls = 0;
  let returns = 0;
  let signal: AbortSignal | undefined;
  const schema = makeSchema("type Query { a: Int } type Subscription { ticks: Int }", {
    Subscription: { ticks: (payload: unknown) => payload },
  });
  Object.assign(schema.fields["Subscription.ticks"] ?? {}, {
    subscribe: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          pulls += 1;
          return pulls === 1 ? Promise.resolve({ done: false, value: 1 }) : gate<never>().promise;
        },
        return: () => {
          returns += 1;
          return where === "return()" ? cleanup.promise : { done: true, value: undefined };
        },
      }),
    }),
  });
  const server = createServer({
    schema,
    plugins: [
      {
        onRequest: (request) => {
          signal = signalOf(request);
        },
      },
    ],
  });
  const response = await server.handle(
    post({ query: "subscription { ticks }" }, { accept: "text/event-stream" }),
  );
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error("no stream");
  }
  await reader.read();
  const pending = reader.read();
  const start = performance.now();
  let ended = false;
  const cancelled = reader.cancel().then(() => {
    ended = true;
  });
  await pending;
  while (signal?.aborted !== true || returns === 0) {
    await flush();
  }
  const ms = performance.now() - start;
  await sleep(20);
  const endedBefore = ended;
  cleanup.resolve({ done: true, value: undefined });
  await cancelled;
  return { ms, endedBefore, endedAfter: ended, returns };
};

if (import.meta.main) {
  const [engine = "", name = ""] = process.argv.slice(2);
  const answer = engine === "hang" ? await hang(name) : await main(engine, name);
  process.stdout.write(JSON.stringify(answer));
}
