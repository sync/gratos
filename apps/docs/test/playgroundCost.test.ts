// The playground's cost budget and response cap (docs/plan.html D7):
//
// - an operation whose estimated cost is over the budget gets a 400, QUERY_TOO_COSTLY, that says
//   the estimate and the limit, and no resolver runs: the review's query (the related pages' HTML
//   under 50 pages, about 44 MiB of JSON), one multiplied by aliases, and one whose `first` comes
//   from a variable;
// - an alias longer than 32 characters is refused (400, ALIAS_TOO_LONG): the answer repeats a key
//   once per list item, beyond the field's cost of 1;
// - the page's examples and the docs' linked operations are well within the budget, and run;
// - each large field's cost is at least the size of its largest value in the content index;
// - an answer that grows past the response cap ends there, with a last error payload in JSON,
//   multipart/mixed and SSE, and the bytes sent, that error included, are never over the cap.
import { readFileSync } from "node:fs";

import { buildSchema, defaultFieldResolver, isObjectType, Kind, parse } from "graphql";
import type { ExecutionArgs, GraphQLSchema } from "graphql";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_QUERY, EXAMPLES } from "../app/routes/playground.tsx";
import { ACCEPT_V02 } from "../app/relay/fetchGraphQL.ts";
import { readParts } from "../app/relay/multipart.ts";
import { getSchema } from "../src/generated/schema.ts";
import { operationCost } from "../src/playground/cost.ts";
import { FIELD_COSTS, PLAYGROUND_LIMITS, PLAYGROUND_PATH } from "../src/playground/limits.ts";
import { playgroundProblems } from "../src/playground/rules.ts";
import { maxResponseBytes } from "../src/playground/server.ts";
import { readIndex } from "../src/services/Content.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const opened: Array<Served> = [];

afterEach(async () => {
  for (const served of opened.splice(0)) {
    await served.close();
  }
});

const open = async (options: Parameters<typeof serve>[0] = {}) => {
  const served = await serve(options);
  opened.push(served);
  return served;
};

const post = (served: Served, body: unknown, accept = "application/graphql-response+json") =>
  fetch(`${served.origin}${PLAYGROUND_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept },
    body: JSON.stringify(body),
  });

const sdl = buildSchema(
  readFileSync(new URL("../src/generated/schema.graphql", import.meta.url), "utf8"),
);

/** The cost of the only operation of `text`. */
const costOf = (text: string, variables?: ExecutionArgs["variableValues"]) => {
  const document = parse(text);
  const operation = document.definitions.find(
    (definition) => definition.kind === Kind.OPERATION_DEFINITION,
  );
  if (operation?.kind !== Kind.OPERATION_DEFINITION) {
    throw new Error("no operation");
  }
  return operationCost(sdl, document, operation, variables);
};

/** The size of the largest of `values`, as JSON, in KiB, rounded up. */
const kibOf = (values: ReadonlyArray<string>) =>
  Math.ceil(Math.max(...values.map((value) => Buffer.byteLength(JSON.stringify(value)))) / 1024);

const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

/** The review's query: the HTML of every related page of the first 50 pages. */
const REVIEW = `{ pages(first: 50) { edges { node { related(first: 50) { edges { node { html } } } } } } }`;
/** The same, four times, under aliases. */
const ALIASED = `{ ${["a", "b", "c", "d"].map((alias) => `${alias}: pages(first: 50) { edges { node { related(first: 50) { edges { node { html } } } } } }`).join(" ")} }`;
/** The same, its `first` from a variable. */
const VARIABLE = `query Related($n: Int) { pages(first: $n) { edges { node { related(first: $n) { edges { node { html } } } } } } }`;

/** The docs schema, with every call of a Query or Page resolver counted. */
const counted = () => {
  const schema = getSchema();
  let calls = 0;
  for (const name of ["Query", "Page"]) {
    const type = schema.getType(name);
    if (!isObjectType(type)) {
      throw new Error(`The docs schema has no ${name}`);
    }
    for (const field of Object.values(type.getFields())) {
      const resolve = field.resolve ?? defaultFieldResolver;
      field.resolve = (source, args, context, info) => {
        calls += 1;
        return resolve(source, args, context, info);
      };
    }
  }
  return { schema, calls: () => calls };
};

interface Answer {
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: { readonly code?: string };
  }>;
  readonly data?: unknown;
  readonly hasNext?: boolean;
}

const answerOf = (text: string): Answer => {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null) {
    throw new Error(`not a GraphQL answer: ${text}`);
  }
  return value;
};

const limit = PLAYGROUND_LIMITS.maxCost.toLocaleString("en");

/** `count` searches for "relay", each under its own alias. */
const searches = (count: number) =>
  `{ ${Array.from({ length: count }, (_, index) => `s${String(index)}: search(query: "relay") { stage }`).join(" ")} }`;

/** Each page's slug, under an alias `length` characters long, for 50 pages. */
const aliased = (length: number) =>
  `{ pages(first: 50) { edges { node { ${"a".repeat(length)}: slug } } } }`;

describe("the playground's cost budget", () => {
  it("refuses the review's query, aliased or not, and runs no resolver (400, QUERY_TOO_COSTLY)", async () => {
    const { schema, calls } = counted();
    const served = await open({ schema });
    for (const [query, variables] of [
      [REVIEW, undefined],
      [ALIASED, undefined],
      [VARIABLE, { n: 50 }],
      [VARIABLE, {}],
    ] as const) {
      const response = await post(served, { query, variables });
      expect(response.status, query).toBe(400);
      const answer = answerOf(await response.text());
      const cost = costOf(query, variables).toLocaleString("en");
      expect(answer.data).toBeUndefined();
      expect(answer.errors).toHaveLength(1);
      expect(answer.errors?.[0]).toMatchObject({
        message: `The operation's estimated cost is ${cost}; the limit is ${limit}.`,
        extensions: { code: "QUERY_TOO_COSTLY" },
      });
    }
    expect(costOf(REVIEW)).toBe(240_152);
    expect(costOf(ALIASED)).toBe(4 * 240_152);
    expect(calls()).toBe(0);
    // A `first` of 1 from the variable keeps it within the budget: it runs.
    const small = await post(served, { query: VARIABLE, variables: { n: 1 } });
    expect(small.status).toBe(200);
    expect(answerOf(await small.text()).errors).toBeUndefined();
    expect(calls()).toBeGreaterThan(0);
  });

  it(`refuses an alias longer than ${String(PLAYGROUND_LIMITS.maxAliasLength)} characters (400, ALIAS_TOO_LONG)`, async () => {
    // The answer repeats a key once per list item; a field's cost of 1 covers a key this short.
    const { schema, calls } = counted();
    const served = await open({ schema });
    const within = await post(served, { query: aliased(PLAYGROUND_LIMITS.maxAliasLength) });
    expect(within.status).toBe(200);
    expect(answerOf(await within.text()).errors).toBeUndefined();
    const before = calls();
    const over = await post(served, { query: aliased(PLAYGROUND_LIMITS.maxAliasLength + 1) });
    expect(over.status).toBe(400);
    expect(answerOf(await over.text())).toEqual({
      errors: [
        {
          message: `An alias is ${String(PLAYGROUND_LIMITS.maxAliasLength + 1)} characters long; the limit is ${String(PLAYGROUND_LIMITS.maxAliasLength)}.`,
          locations: [{ line: 1, column: 37 }],
          extensions: { code: "ALIAS_TOO_LONG" },
        },
      ],
    });
    expect(calls()).toBe(before);
    expect(playgroundProblems(sdl, aliased(PLAYGROUND_LIMITS.maxAliasLength + 1))).toEqual([
      `An alias is ${String(PLAYGROUND_LIMITS.maxAliasLength + 1)} characters long; the limit is ${String(PLAYGROUND_LIMITS.maxAliasLength)}.`,
    ]);
  });

  it("prices a search's ranking, so one operation runs fewer than ten", () => {
    expect(costOf(searches(9))).toBeLessThanOrEqual(PLAYGROUND_LIMITS.maxCost);
    expect(costOf(searches(10))).toBeGreaterThan(PLAYGROUND_LIMITS.maxCost);
  });

  it("counts deferred and streamed parts, and fragments, as the rest", () => {
    const plain = costOf(`{ pages { edges { node { html } } } }`);
    expect(costOf(`{ pages { edges { node { ... @defer { html } } } } }`)).toBe(plain);
    expect(costOf(`{ pages { edges @stream(initialCount: 1) { node { html } } } }`)).toBe(plain);
    expect(
      costOf(`{ pages { ...P } } fragment P on PageConnection { edges { node { html } } }`),
    ).toBe(plain);
    expect(plain).toBeGreaterThan(PLAYGROUND_LIMITS.maxCost);
    expect(playgroundProblems(sdl, `{ pages { edges { node { html } } } }`)).toEqual([
      `costs ${plain.toLocaleString("en")}; the limit is ${limit}`,
    ]);
  });

  it("leaves room to spare for the page's examples and the docs' linked operations, which run", async () => {
    const linked = readIndex().pages.flatMap((page) =>
      [...page.html.matchAll(/<a class="code-playground" href="([^"]+)">/g)].map(
        ([, href = ""]) =>
          new URL(href.replaceAll("&amp;", "&"), "http://docs.test").searchParams.get("query") ??
          "",
      ),
    );
    expect(linked).toHaveLength(2);
    const queries = [DEFAULT_QUERY, ...EXAMPLES.map((example) => example.query), ...linked];
    const costs = queries.map((query) => costOf(query));
    process.stdout.write(`playground costs: ${costs.join(", ")} (limit ${limit})\n`);
    for (const cost of costs) {
      expect(cost).toBeLessThanOrEqual(PLAYGROUND_LIMITS.maxCost / 2);
    }
    const served = await open();
    for (const query of queries) {
      expect(playgroundProblems(sdl, query), query).toEqual([]);
      const response = await post(served, { query }, ACCEPT_V02);
      expect(response.status, query).toBe(200);
      // Each runs to completion: at least one payload, the last one final when it is incremental,
      // and no error at any level (the payload's, an incremental entry's, a completed entry's).
      const answers = [];
      for await (const part of readParts(response)) {
        answers.push(answerOf(part));
      }
      expect(answers.length, query).toBeGreaterThan(0);
      // An incremental answer (any payload with hasNext) ends with hasNext: false, said outright.
      if (answers.some((answer) => "hasNext" in answer)) {
        expect(answers.at(-1)?.hasNext, query).toBe(false);
      }
      expect(JSON.stringify(answers), query).not.toContain('"errors"');
    }
  });

  it("costs each large field at least its largest value in the content index, in KiB", () => {
    const index = readIndex();
    const fields = [
      ["Page.html", FIELD_COSTS["Page.html"], index.pages.map((page) => page.html)],
      [
        "Page.description",
        FIELD_COSTS["Page.description"],
        index.pages.map((page) => page.description),
      ],
      [
        "CodeSample.typescriptHtml",
        FIELD_COSTS["CodeSample.typescriptHtml"],
        index.samples.map((sample) => sample.typescriptHtml),
      ],
      [
        "CodeSample.typescript",
        FIELD_COSTS["CodeSample.typescript"],
        index.samples.map((sample) => sample.typescript),
      ],
      [
        "CodeSample.sdlHtml",
        FIELD_COSTS["CodeSample.sdlHtml"],
        index.samples.map((sample) => sample.sdlHtml),
      ],
      ["CodeSample.sdl", FIELD_COSTS["CodeSample.sdl"], index.samples.map((sample) => sample.sdl)],
      [
        "ChangelogEntry.html",
        FIELD_COSTS["ChangelogEntry.html"],
        index.changelog.map((entry) => entry.html),
      ],
    ] as const;
    // Every field FIELD_COSTS names is measured here, but the snippet (bound by construction).
    expect([...fields.map(([field]) => field), "SearchHit.snippet"].toSorted()).toEqual(
      Object.keys(FIELD_COSTS).toSorted(),
    );
    for (const [field, cost, values] of fields) {
      expect(cost, field).toBeGreaterThanOrEqual(kibOf(values));
    }
  });
});

/** The docs schema whose Page.description is `bytes` long in an operation named Big. */
const bigSchema = (bytes: number): GraphQLSchema => {
  const schema = getSchema();
  const page = schema.getType("Page");
  const field = isObjectType(page) ? page.getFields()["description"] : undefined;
  if (field === undefined) {
    throw new Error("The docs schema has no Page.description");
  }
  const big = "x".repeat(bytes);
  const resolve = field.resolve ?? defaultFieldResolver;
  field.resolve = (source, args, context, info) =>
    info.operation.name?.value === "Big" ? big : resolve(source, args, context, info);
  return schema;
};

const TOO_LARGE = {
  message: `The answer is larger than the playground's ${String(PLAYGROUND_LIMITS.maxResponseBytes / 1024 / 1024)} MiB limit.`,
  extensions: { code: "RESPONSE_TOO_LARGE" },
};

describe("the playground's response cap", () => {
  it("ends an answer that grows past it, with a last error payload, in JSON, multipart and SSE", async () => {
    const served = await open({ schema: bigSchema(PLAYGROUND_LIMITS.maxResponseBytes + 1) });

    // JSON: one result, larger than the cap. Nothing of it is sent: the error is the answer.
    const json = await post(served, { query: `query Big { page(slug: "relay") { description } }` });
    expect(json.status).toBe(200);
    const jsonBytes = await bytesOf(json);
    expect(jsonBytes.byteLength).toBeLessThan(1024);
    expect(answerOf(new TextDecoder().decode(jsonBytes))).toEqual({
      data: null,
      errors: [TOO_LARGE],
    });

    // multipart/mixed: the initial payload, then the deferred one passes the cap.
    const multipart = await post(
      served,
      { query: `query Big { page(slug: "relay") { title ... @defer { description } } }` },
      ACCEPT_V02,
    );
    expect(multipart.headers.get("content-type")).toMatch(/^multipart\/mixed/);
    const parts: Array<Answer> = [];
    for await (const part of readParts(multipart)) {
      parts.push(answerOf(part));
    }
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({ data: { page: { title: "Relay" } }, hasNext: true });
    expect(parts[1]).toEqual({ errors: [TOO_LARGE], hasNext: false });

    // SSE: the one result passes the cap; the error is the last event, then complete.
    const sse = await post(
      served,
      { query: `query Big { page(slug: "relay") { description } }` },
      "text/event-stream",
    );
    expect(sse.headers.get("content-type")).toMatch(/^text\/event-stream/);
    const events = await sse.text();
    expect(events.length).toBeLessThan(1024);
    expect(events).toBe(
      `event: next\ndata: ${JSON.stringify({ errors: [TOO_LARGE] })}\n\nevent: complete\ndata:\n\n`,
    );

    // An answer within the cap is sent as it is.
    const within = await post(served, { query: `{ page(slug: "relay") { html } }` });
    expect(answerOf(await within.text()).data).toMatchObject({
      page: { html: expect.any(String) },
    });
  });

  it("never sends more than the cap, its last error included, in JSON, multipart and SSE", async () => {
    const cap = PLAYGROUND_LIMITS.maxResponseBytes;
    const plugin = maxResponseBytes(cap);
    /** The bytes the capped answer sends for a body of these chunks, of `contentType`. */
    const capped = async (contentType: string, sizes: ReadonlyArray<number>) => {
      const chunks = sizes.map((size) => new Uint8Array(size).fill(0x78));
      const body = new ReadableStream<Uint8Array>({
        pull: (controller) => {
          const chunk = chunks.shift();
          if (chunk === undefined) {
            controller.close();
          } else {
            controller.enqueue(chunk);
          }
        },
      });
      const response = new Response(body, { headers: { "content-type": contentType } });
      const replaced = await plugin.onResponse?.(response, new Request("http://docs.test/"), {});
      return new TextDecoder().decode(await bytesOf(replaced ?? response));
    };
    const multipart = `multipart/mixed; boundary="-"; deferSpec=20220824`;
    // A first chunk a few bytes short of the cap, then one that passes it: the error must fit.
    for (const [contentType, ending] of [
      [multipart, "\r\n-----\r\n"],
      ["text/event-stream; charset=utf-8", "event: complete\ndata:\n\n"],
    ] as const) {
      for (const first of [cap - 10, cap - 200, cap - 1000, 1000]) {
        const sent = await capped(contentType, [first, cap]);
        expect(Buffer.byteLength(sent), `${contentType}: ${String(first)}`).toBeLessThanOrEqual(
          cap,
        );
        expect(sent).toContain('"RESPONSE_TOO_LARGE"');
        expect(sent.endsWith(ending)).toBe(true);
      }
    }
    // A last chunk that completes the answer exactly at the cap is sent as it is, with no error.
    const whole = await capped("text/event-stream; charset=utf-8", [cap - 100, 100]);
    expect(Buffer.byteLength(whole)).toBe(cap);
    expect(whole).not.toContain('"RESPONSE_TOO_LARGE"');
    // JSON is one chunk: the cap itself passes, one byte more is the error alone.
    expect(Buffer.byteLength(await capped("application/json", [cap]))).toBe(cap);
    const json = await capped("application/json", [cap + 1]);
    expect(answerOf(json)).toEqual({ data: null, errors: [TOO_LARGE] });
  });
});
