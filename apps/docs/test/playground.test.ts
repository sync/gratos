// The playground's server (docs/plan.html D7, "Done when"), served with the host's routes over the
// production build: /graphql/playground takes queries as text, within its limits, and /graphql
// still takes persisted documents only.
//
// - a mutation gets the schema's validation error (400); a subscription is refused (400,
//   QUERIES_ONLY), for a JSON client and an SSE-only one; a query over the depth, token or body
//   limit gets its documented error;
// - a query that asks for more than 50 items gets 50;
// - an invalid cursor or id is echoed at most 64 characters long, and not reported; every error
//   message is cut at 300 characters (a variable that does not coerce, an unknown operation name,
//   a syntax or validation error), with its code and path kept, and no request error is
//   reported; a MissingRecord (broken content) is reported;
// - an operation held past the deadline (5 s; 2.5 s in these tests) is aborted: the resolver sees the abort kind client, a JSON client
//   gets a 504, a multipart one a body that ends;
// - the deadline covers the whole request: a body that trickles in past it gets the 504 at the
//   deadline, with its connection closed once that is sent, and a client that stops reading a
//   large answer has its slot freed by then;
// - a ninth concurrent operation gets a 429, whatever the transports of the eight, and a slot is
//   released on every end: completion, abort, error and deadline; a body still coming in holds none;
// - at most 8 @defer and @stream (400), and never Relay's incremental format (406);
// - while the playground is saturated, a docs page renders within its normal time.
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import type { Socket } from "node:net";

import { Predicate } from "effect";
import { Kind, parse } from "gratos-server/graphql";
import { afterEach, describe, expect, it } from "vitest";

import { ACCEPT_V02 } from "../app/relay/fetchGraphQL.ts";
import { readParts } from "../app/relay/multipart.ts";
import { DEPTH_MARGIN, PLAYGROUND_LIMITS, PLAYGROUND_PATH } from "../src/playground/limits.ts";
import { playgroundProblems, playgroundSchema } from "../src/playground/rules.ts";
import { boundErrors, makeLimiter } from "../src/playground/server.ts";
import { persistedDocuments } from "../src/host/persisted.ts";
import { readIndex } from "../src/services/Content.ts";
import { echoed } from "../src/services/errors.ts";
import { selectionDepth } from "gratos-server";
import { heldSchema } from "./support/held.ts";
import { withResolver } from "./support/schema.ts";
import { serve, until } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const opened: Array<Served> = [];
const clients: Array<AbortController> = [];
/**
 * The answers the clients hold. Node closes the connection of a response that is garbage collected
 * before its body is read, which would free its slot.
 */
const answers: Array<Promise<Response | undefined>> = [];
const sockets: Array<{ readonly destroy: () => void }> = [];

afterEach(async () => {
  answers.length = 0;
  for (const client of clients.splice(0)) {
    client.abort();
  }
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  for (const served of opened.splice(0)) {
    await served.close();
  }
});

const open = async (options: Parameters<typeof serve>[0] = {}) => {
  const served = await serve(options);
  opened.push(served);
  return served;
};

interface Post {
  readonly accept?: string | undefined;
  readonly signal?: AbortSignal | null | undefined;
  readonly path?: string | undefined;
}

/** POSTs `body` (an object, sent as JSON, or a string as it is) to the playground. */
const post = (served: Served, body: unknown, options: Post = {}) =>
  fetch(`${served.origin}${options.path ?? PLAYGROUND_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: options.accept ?? "application/graphql-response+json, application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: options.signal ?? null,
  });

interface ErrorBody {
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: { readonly code?: string };
  }>;
  readonly data?: unknown;
}

const isErrorBody = (value: unknown): value is ErrorBody =>
  typeof value === "object" && value !== null;

const jsonOf = async (response: Response): Promise<ErrorBody> => {
  const body: unknown = await response.json();
  if (!isErrorBody(body)) {
    throw new Error(`not a GraphQL body: ${JSON.stringify(body)}`);
  }
  return body;
};

const codesOf = (body: ErrorBody) => (body.errors ?? []).map((error) => error.extensions?.code);

/** `{`, then `aN: __typename` (3 tokens) `count` times, then `}`: 3 * count + 2 tokens. */
const fields = (count: number) =>
  `{ ${Array.from({ length: count }, (_, n) => `a${String(n)}: __typename`).join(" ")} }`;

/** A JSON body of exactly `bytes` bytes, padded in a variable. */
const body = (bytes: number) => {
  const shell = JSON.stringify({ query: "{ __typename }", variables: { pad: "" } });
  return JSON.stringify({
    query: "{ __typename }",
    variables: { pad: "x".repeat(bytes - shell.length) },
  });
};

/** The edges of a `{ pages { edges … } }` answer. */
const edgesOf = (value: unknown): ReadonlyArray<unknown> => {
  const data = Predicate.hasProperty(value, "data") ? value.data : undefined;
  const pages = Predicate.hasProperty(data, "pages") ? data.pages : undefined;
  const edges = Predicate.hasProperty(pages, "edges") ? pages.edges : undefined;
  return Array.isArray(edges) ? edges : [];
};

const median = (values: ReadonlyArray<number>) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** A query `levels` fields deep: page, then `levels - 2` nexts, then title. */
const deepQuery = (levels: number) =>
  `{ page(slug: "relay") { ${"next { ".repeat(levels - 2)}title${" }".repeat(levels - 2)} } }`;

const defers = (count: number) => "... @defer { title } ".repeat(count);

const inline = (count: number) => `{ page(slug: "relay") { ${defers(count)} } }`;
// Two in the fragment, spread `count` times.
const spread = (count: number) =>
  `{ ${Array.from({ length: count }, (_, n) => `p${String(n)}: page(slug: "relay") { ...F }`).join(" ")} } fragment F on Page { ${defers(2)} }`;

describe("the playground's limits", () => {
  it("answers a query sent as text, over JSON", async () => {
    const served = await open();
    const response = await post(served, { query: `{ page(slug: "relay") { title } }` });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { page: { title: "Relay" } } });
  });

  it("gives a mutation the schema's validation error (400)", async () => {
    const served = await open();
    const response = await post(served, { query: "mutation { anything }" });
    expect(response.status).toBe(400);
    const body = await jsonOf(response);
    expect(body.data).toBeUndefined();
    expect(body.errors?.[0]?.message).toBe("The schema has no mutation root.");
  });

  it("refuses a subscription (400, QUERIES_ONLY) for a JSON client and an SSE-only one, and never starts it", async () => {
    const served = await open();
    const subscription = { query: `subscription { search(query: "relay") { stage } }` };
    const json = await post(served, subscription);
    expect(json.status).toBe(400);
    const body = await jsonOf(json);
    expect(codesOf(body)).toEqual(["QUERIES_ONLY"]);
    expect(body.errors?.[0]?.message).toBe("The playground runs queries only, not a subscription.");
    // An SSE-only client gets every GraphQL request error as one event (server.md).
    const sse = await post(served, subscription, { accept: "text/event-stream" });
    expect(sse.status).toBe(200);
    expect(sse.headers.get("content-type")).toMatch(/^text\/event-stream/);
    const events = await sse.text();
    expect(events).toContain('"code":"QUERIES_ONLY"');
    expect(events).toContain("event: complete");
    // The search's Stream never ran (it records its end in the probe).
    expect(served.probe.ends().filter((end) => end.field === "Subscription.search")).toEqual([]);
  });

  it(`refuses a query deeper than ${String(PLAYGROUND_LIMITS.maxDepth)} (400, MAX_DEPTH_EXCEEDED)`, async () => {
    const served = await open();
    const deepest = await post(served, { query: deepQuery(PLAYGROUND_LIMITS.maxDepth) });
    expect(deepest.status).toBe(200);
    expect((await jsonOf(deepest)).errors).toBeUndefined();
    const deeper = await post(served, { query: deepQuery(PLAYGROUND_LIMITS.maxDepth + 1) });
    expect(deeper.status).toBe(400);
    const body = await jsonOf(deeper);
    expect(codesOf(body)).toEqual(["MAX_DEPTH_EXCEEDED"]);
    expect(body.errors?.[0]?.message).toBe(
      `The operation is nested ${String(PLAYGROUND_LIMITS.maxDepth + 1)} levels deep; the limit is ${String(PLAYGROUND_LIMITS.maxDepth)}.`,
    );
  });

  it(`refuses a document of more than ${String(PLAYGROUND_LIMITS.maxTokens)} tokens (400)`, async () => {
    const served = await open();
    const within = await post(served, { query: fields(332) }); // 998 tokens
    expect(within.status).toBe(200);
    const over = await post(served, { query: fields(333) }); // 1001 tokens
    expect(over.status).toBe(400);
    expect((await jsonOf(over)).errors?.[0]?.message).toBe(
      `Syntax Error: The document has more than ${String(PLAYGROUND_LIMITS.maxTokens)} tokens.`,
    );
  });

  it(`refuses a body over ${String(PLAYGROUND_LIMITS.maxBodyBytes / 1024)} KiB (413)`, async () => {
    const served = await open();
    expect(body(PLAYGROUND_LIMITS.maxBodyBytes)).toHaveLength(PLAYGROUND_LIMITS.maxBodyBytes);
    expect((await post(served, body(PLAYGROUND_LIMITS.maxBodyBytes))).status).toBe(200);
    expect((await post(served, body(PLAYGROUND_LIMITS.maxBodyBytes + 1))).status).toBe(413);
  });

  it(`refuses more than ${String(PLAYGROUND_LIMITS.maxDeferred)} @defer and @stream (400, TOO_MANY_DEFERRED), through fragments too`, async () => {
    const { maxDeferred } = PLAYGROUND_LIMITS;
    const schema = playgroundSchema(
      readFileSync(new URL("../src/generated/schema.graphql", import.meta.url), "utf8"),
    );
    const served = await open();
    for (const query of [inline(maxDeferred), spread(maxDeferred / 2)]) {
      expect((await post(served, { query }, { accept: ACCEPT_V02 })).status, query).toBe(200);
      expect(playgroundProblems(schema, query)).toEqual([]);
    }
    for (const [query, count] of [
      [inline(maxDeferred + 1), maxDeferred + 1],
      [spread(maxDeferred / 2 + 1), maxDeferred + 2],
      [
        `{ page(slug: "relay") { ${defers(maxDeferred)} related { edges @stream { node { slug } } } } }`,
        maxDeferred + 1,
      ],
    ] as const) {
      const answered = await post(served, { query }, { accept: ACCEPT_V02 });
      expect(answered.status, query).toBe(400);
      expect(codesOf(await jsonOf(answered))).toEqual(["TOO_MANY_DEFERRED"]);
      expect(playgroundProblems(schema, query)).toEqual([
        `uses @defer and @stream ${String(count)} times; the limit is ${String(maxDeferred)}`,
      ]);
    }
  });

  it("refuses Relay's incremental format, however the Accept header writes it (406)", async () => {
    const served = await open();
    const query = `{ page(slug: "relay") { title ... @defer(label: "a") { html } } }`;
    for (const value of ["relay", '"relay"', "RELAY", String.raw`"re\lay"`]) {
      const accept = `multipart/mixed; incrementalSpec=${value}, application/json;q=0.5`;
      const answered = await post(served, { query }, { accept });
      expect(answered.status, value).toBe(406);
      expect(codesOf(await jsonOf(answered))).toEqual(["NOT_ACCEPTABLE"]);
    }
  });

  it("gives 50 items to a query that asks for more, or for no number", async () => {
    const served = await open();
    expect(readIndex().pages.length).toBeGreaterThan(50);
    for (const args of ["(first: 500)", "(first: 51)", ""]) {
      const response = await post(served, {
        query: `{ pages${args} { edges { node { slug } } pageInfo { hasNextPage } } }`,
      });
      const body: unknown = await response.json();
      expect(body, args).toMatchObject({ data: { pages: { pageInfo: { hasNextPage: true } } } });
      expect(edgesOf(body), args).toHaveLength(50);
    }
  });

  it("answers a 30 KiB cursor or id with a short message, and reports nothing", async () => {
    const served = await open();
    const long = "x".repeat(30 * 1024);
    const echoed = `${"x".repeat(64)}…`;
    for (const [query, code, message] of [
      [
        `query Long($value: String!) { a: pages(after: $value) { edges { cursor } } b: pages(after: $value) { edges { cursor } } }`,
        "BAD_USER_INPUT",
        `${echoed} is not a cursor of this list.`,
      ],
      [
        `query Long($value: ID!) { a: node(id: $value) { id } b: node(id: $value) { id } }`,
        "NOT_FOUND",
        `No record has the id ${echoed}`,
      ],
    ] as const) {
      const response = await post(served, { query, variables: { value: long } });
      expect(response.status).toBe(200);
      const body = await jsonOf(response);
      expect(codesOf(body)).toEqual([code, code]);
      expect(body.errors?.map((error) => error.message)).toEqual([message, message]);
    }
    // Expected input errors: the error logger hears nothing of them.
    expect(served.reported).toEqual([]);
  });

  it(`bounds every error message at ${String(PLAYGROUND_LIMITS.maxMessageLength)} characters, and reports no request error`, async () => {
    const served = await open();
    const long = "7".repeat(30 * 1024);
    const limit = PLAYGROUND_LIMITS.maxMessageLength;
    // An unknown operation name and a validation error (answered before execution), for a JSON
    // client and an SSE-only one: the errors that quote what the client sent.
    const cases = [
      [{ query: "{ __typename }", operationName: long }, `Unknown operation named "777`],
      [{ query: `{ x${long} }` }, "Field x777"],
    ] as const;
    for (const [[body, start], accept] of cases.flatMap((each) => [
      [each, undefined] as const,
      [each, "text/event-stream"] as const,
    ])) {
      const response = await post(served, body, { accept });
      const text = await response.text();
      const json = accept === undefined ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? "");
      const answer: unknown = JSON.parse(json);
      if (!isErrorBody(answer)) {
        throw new Error(`not a GraphQL body: ${json}`);
      }
      const [error] = answer.errors ?? [];
      expect(answer.errors, start).toHaveLength(1);
      expect(error?.message.startsWith(start), error?.message.slice(0, 120)).toBe(true);
      expect(error?.message.endsWith("…")).toBe(true);
      expect(Array.from(error?.message ?? "")).toHaveLength(limit + 1);
      expect(text.length).toBeLessThan(1024);
    }
    // Request errors: the error logger hears nothing of them.
    expect(served.reported).toEqual([]);
  });

  it("bounds an SSE answer's error whose JSON holds U+2028 or U+2029", async () => {
    const plugin = boundErrors(PLAYGROUND_LIMITS.maxMessageLength);
    for (const separator of ["\u2028", "\u2029"]) {
      const answer = JSON.stringify({ errors: [{ message: `${separator}${"x".repeat(1000)}` }] });
      const body = `event: next\ndata: ${answer}\n\nevent: complete\ndata:\n\n`;
      const response = new Response(body, {
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
      const replaced = await plugin.onResponse?.(response, new Request("http://docs.test/"), {});
      const text = await (replaced ?? response).text();
      const data = text.split("\n").find((line) => line.startsWith("data: {")) ?? "";
      const parsed: unknown = JSON.parse(data.slice("data: ".length));
      if (!isErrorBody(parsed)) {
        throw new Error(`not a GraphQL body: ${data}`);
      }
      const [error] = parsed.errors ?? [];
      expect(Array.from(error?.message ?? "")).toHaveLength(PLAYGROUND_LIMITS.maxMessageLength + 1);
      expect(text.endsWith("event: complete\ndata:\n\n")).toBe(true);
    }
  });

  it("keeps a bounded error's path, locations and code", () => {
    const plugin = boundErrors(PLAYGROUND_LIMITS.maxMessageLength);
    const error = {
      message: "x".repeat(1000),
      path: ["page", "title"],
      extensions: { code: "SOMETHING" },
    };
    const replaced = plugin.onResult?.(
      { data: null, errors: [error] },
      {},
      new Request("http://docs.test/"),
    );
    const [bounded] = replaced?.errors ?? [];
    expect(bounded?.message).toBe(`${"x".repeat(PLAYGROUND_LIMITS.maxMessageLength)}…`);
    expect(bounded?.path).toEqual(["page", "title"]);
    expect(bounded?.extensions).toEqual({ code: "SOMETHING" });
  });

  it("reports a MissingRecord (broken content, not the caller's input)", async () => {
    const index = readIndex();
    const served = await open({
      content: {
        ...index,
        pages: index.pages.map((page) =>
          page.slug === "relay" ? { ...page, section: "no-such-section" } : page,
        ),
      },
    });
    const response = await post(served, { query: `{ page(slug: "relay") { section { title } } }` });
    const body = await jsonOf(response);
    expect(codesOf(body)).toEqual(["INTERNAL"]);
    expect(body.errors?.[0]?.message).toBe("The content index has no section no-such-section");
    expect(served.reported.map((error) => error.message)).toEqual([
      "The content index has no section no-such-section",
    ]);
  });

  it("leaves /graphql as it was: a text query is refused (PERSISTED_DOCUMENT_REQUIRED)", async () => {
    const served = await open();
    const response = await post(
      served,
      { query: `{ page(slug: "relay") { title } }` },
      { path: "/graphql" },
    );
    expect(response.status).toBe(400);
    expect(codesOf(await jsonOf(response))).toEqual(["PERSISTED_DOCUMENT_REQUIRED"]);
  });
});

describe("the depth limit", () => {
  it(`is the deepest of the docs' own operations plus ${String(DEPTH_MARGIN)}`, () => {
    const depths = Object.values(persistedDocuments()).flatMap((text) => {
      const document = parse(text);
      return document.definitions.flatMap((definition) =>
        definition.kind === Kind.Operation
          ? [selectionDepth(document, definition.selectionSet)]
          : [],
      );
    });
    expect(Math.max(...depths) + DEPTH_MARGIN).toBe(PLAYGROUND_LIMITS.maxDepth);
  });

  it("playgroundProblems says what the server would refuse, and nothing for a query it runs", () => {
    const schema = playgroundSchema(
      readFileSync(new URL("../src/generated/schema.graphql", import.meta.url), "utf8"),
    );
    expect(
      playgroundProblems(schema, `{ page(slug: "relay") { title ... @defer { html } } }`),
    ).toEqual([]);
    expect(playgroundProblems(schema, deepQuery(PLAYGROUND_LIMITS.maxDepth))).toEqual([]);
    expect(playgroundProblems(schema, deepQuery(PLAYGROUND_LIMITS.maxDepth + 1))).toEqual([
      `nested ${String(PLAYGROUND_LIMITS.maxDepth + 1)} levels deep; the limit is ${String(PLAYGROUND_LIMITS.maxDepth)}`,
    ]);
    expect(playgroundProblems(schema, `subscription { search(query: "a") { stage } }`)).toEqual([
      "The playground runs queries only, not a subscription.",
    ]);
    expect(playgroundProblems(schema, "{ viewer { feed { id } } }")).toEqual([
      "Field viewer is not defined on Query.",
    ]);
    expect(playgroundProblems(schema, `{ ${"__typename ".repeat(1000)}}`)).toHaveLength(1);
  });
});

describe("echoed", () => {
  it("keeps a value of 64 characters, and cuts a longer one at 64 code points", () => {
    expect(echoed("x".repeat(64))).toBe("x".repeat(64));
    expect(echoed("x".repeat(65))).toBe(`${"x".repeat(64)}…`);
    // 64 emoji are 128 code units, and stay whole; one more is cut, never inside a pair.
    expect(echoed("😀".repeat(64))).toBe("😀".repeat(64));
    expect(echoed("😀".repeat(65))).toBe(`${"😀".repeat(64)}…`);
  });
});

describe("makeLimiter", () => {
  it("refuses one slot more than its maximum, and a release counts once", () => {
    const limiter = makeLimiter(2);
    const first = limiter.tryAcquire();
    const second = limiter.tryAcquire();
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(limiter.tryAcquire()).toBeUndefined();
    first?.();
    first?.();
    expect(limiter.active()).toBe(1);
    expect(limiter.tryAcquire()).toBeDefined();
    expect(limiter.tryAcquire()).toBeUndefined();
  });
});

/** `held: related` is held until its operation is aborted; the test counts their starts. */
const holding = () => {
  let started = 0;
  const schema = heldSchema("Page", "related", (info) => {
    if (info.path.at(-1) !== "held") {
      return false;
    }
    started += 1;
    return true;
  });
  return { schema, started: () => started };
};

const HELD = `query Held { page(slug: "relay") { held: related(first: 1) { edges { node { slug } } } } }`;
const HELD_DEFERRED = `query Held { page(slug: "relay") { title ... @defer { held: related(first: 1) { edges { node { slug } } } } } }`;

/**
 * Starts a held operation: "held" once its resolver has started (it holds a slot), or the status
 * the playground answered at once (a 429).
 */
const startHeld = async (
  served: Served,
  started: () => number,
  options: { readonly query?: string; readonly accept?: string } = {},
): Promise<{ readonly outcome: "held" | number; readonly client: AbortController }> => {
  const client = new AbortController();
  clients.push(client);
  const before = started();
  const answered = post(
    served,
    { query: options.query ?? HELD },
    { accept: options.accept, signal: client.signal },
  ).then(
    (response) => response,
    () => undefined,
  );
  answers.push(answered);
  const outcome = await Promise.race([
    answered.then((response) =>
      response === undefined || response.status === 200 ? undefined : response.status,
    ),
    until(() => (started() > before ? ("held" as const) : undefined), { timeoutMs: 5000 }),
  ]);
  if (outcome === undefined) {
    // A multipart answer comes with its initial payload, before the deferred resolver holds.
    return {
      outcome: await until(() => (started() > before ? ("held" as const) : undefined)),
      client,
    };
  }
  return { outcome, client };
};

/** How many held resolvers have ended (the probe records each). */
const heldEnds = (served: Served) =>
  served.probe.ends().filter((end) => end.field === "Page.related").length;

/** Waits until `count` held resolvers have ended. */
const endsReach = (served: Served, count: number) =>
  until(() => (heldEnds(served) >= count ? true : undefined), {
    message: `fewer than ${String(count)} held resolvers ended`,
  });

/**
 * How many slots are free: held operations until one gets the 429, then all aborted, and their
 * resolvers ended.
 */
const freeSlots = async (served: Served, started: () => number): Promise<number> => {
  const before = heldEnds(served);
  const held: Array<AbortController> = [];
  try {
    for (;;) {
      const { outcome, client } = await startHeld(served, started);
      if (outcome !== "held") {
        expect(outcome).toBe(429);
        return held.length;
      }
      held.push(client);
    }
  } finally {
    for (const client of held) {
      client.abort();
    }
    await endsReach(served, before + held.length);
  }
};

/** Waits until `count` slots are free (a slot is released once its response has ended). */
const freeReach = (served: Served, started: () => number, count: number) =>
  until(async () => ((await freeSlots(served, started)) === count ? true : undefined), {
    message: `the playground never had ${String(count)} free slots`,
  });

describe("the playground's concurrency limit", () => {
  it("answers a ninth operation, whatever the transports of the eight, with a 429 and a Retry-After", async () => {
    const { schema, started } = holding();
    const served = await open({ schema });
    // Three JSON clients, three multipart ones (their deferred part held), two SSE-only ones.
    const transports = [
      ...Array.from({ length: 3 }, () => ({})),
      ...Array.from({ length: 3 }, () => ({ query: HELD_DEFERRED, accept: ACCEPT_V02 })),
      ...Array.from({ length: 2 }, () => ({ accept: "text/event-stream" })),
    ];
    for (const options of transports) {
      expect((await startHeld(served, started, options)).outcome).toBe("held");
    }
    for (const options of [{}, { accept: ACCEPT_V02 }, { accept: "text/event-stream" }]) {
      const ninth = await post(served, { query: `{ __typename }` }, options);
      expect(ninth.status).toBe(429);
      expect(ninth.headers.get("retry-after")).toBe(String(PLAYGROUND_LIMITS.retryAfterSeconds));
      expect(codesOf(await jsonOf(ninth))).toEqual(["TOO_MANY_OPERATIONS"]);
    }
    // A body that says it is too large needs no slot to be refused.
    const large = await post(served, "x".repeat(PLAYGROUND_LIMITS.maxBodyBytes + 1));
    expect(large.status).toBe(413);
  });

  it("releases a slot on completion, on an abort and on an error", async () => {
    const { schema, started } = holding();
    const served = await open({ schema });
    expect(await freeSlots(served, started)).toBe(PLAYGROUND_LIMITS.maxConcurrent);
    // Seven held: one slot left, which every request below takes and gives back.
    for (let index = 0; index < PLAYGROUND_LIMITS.maxConcurrent - 1; index += 1) {
      expect((await startHeld(served, started)).outcome).toBe("held");
    }
    // Completion, one request after the other: JSON, multipart and SSE. Each finds the slot free
    // as soon as it has read the previous answer to its end.
    for (let index = 0; index < 5; index += 1) {
      expect((await post(served, { query: "{ __typename }" })).status).toBe(200);
      const multipart = await post(
        served,
        { query: `{ page(slug: "relay") { title ... @defer { html } } }` },
        { accept: ACCEPT_V02 },
      );
      expect(multipart.headers.get("content-type")).toMatch(/^multipart\/mixed/);
      await multipart.text();
      const sse = await post(served, { query: "{ __typename }" }, { accept: "text/event-stream" });
      expect(sse.status).toBe(200);
      await sse.text();
    }
    // Errors: a validation error, a syntax error, a body too large, a body that is not JSON.
    for (let index = 0; index < 5; index += 1) {
      expect((await post(served, { query: "{ nope }" })).status).toBe(400);
      expect((await post(served, { query: "{" })).status).toBe(400);
      expect((await post(served, "x".repeat(PLAYGROUND_LIMITS.maxBodyBytes + 1))).status).toBe(413);
      expect((await post(served, "not json")).status).toBe(400);
    }
    expect(await freeSlots(served, started)).toBe(1);
    // An abort: a client that leaves before the answer, and one that leaves mid-stream.
    for (let index = 0; index < 3; index += 1) {
      const before = heldEnds(served);
      const { outcome, client } = await startHeld(served, started);
      expect(outcome).toBe("held");
      client.abort();
      await endsReach(served, before + 1);
      await freeReach(served, started, 1);
      // A multipart client has its initial payload when its deferred resolver holds.
      const streaming = await startHeld(served, started, {
        query: HELD_DEFERRED,
        accept: ACCEPT_V02,
      });
      expect(streaming.outcome).toBe("held");
      streaming.client.abort();
      await endsReach(served, before + 2);
      await freeReach(served, started, 1);
    }
  });
});

/**
 * The deadline these tests run with: shorter than the playground's 5 s, so they do not wait 5 s
 * each, and long enough for every margin they check.
 */
const DEADLINE_MS = 2500;

describe("the playground's deadline", () => {
  it("is 5 s, unless a test shortens it", () => {
    expect(PLAYGROUND_LIMITS.deadlineMs).toBe(5000);
  });

  it("aborts an operation held past the deadline: the resolver sees client, and its slot is released", async () => {
    const { schema, started } = holding();
    const served = await open({ schema, playgroundDeadlineMs: DEADLINE_MS });
    const t0 = performance.now();
    // A JSON client and a multipart one, at once.
    const json = post(served, { query: HELD });
    const multipart = await post(served, { query: HELD_DEFERRED }, { accept: ACCEPT_V02 });
    expect(multipart.status).toBe(200);
    const parts: Array<{ readonly at: number; readonly text: string }> = [];
    const read = (async () => {
      for await (const text of readParts(multipart)) {
        parts.push({ at: performance.now() - t0, text });
      }
    })();
    const answered = await json;
    const elapsed = performance.now() - t0;
    expect(answered.status).toBe(504);
    expect(codesOf(await jsonOf(answered))).toEqual(["DEADLINE_EXCEEDED"]);
    expect(elapsed).toBeGreaterThanOrEqual(DEADLINE_MS - 50);
    expect(elapsed).toBeLessThan(DEADLINE_MS + 2000);
    await read;
    // The initial payload came at once; the body ended at the deadline, with nothing after it.
    expect(parts).toHaveLength(1);
    expect(parts[0]?.at).toBeLessThan(1000);
    expect(JSON.parse(parts[0]?.text ?? "{}")).toMatchObject({
      data: { page: { title: "Relay" } },
      hasNext: true,
    });
    const ends = await until(() => {
      const held = served.probe.ends().filter((end) => end.field === "Page.related");
      return held.length === 2 ? held : undefined;
    });
    expect(ends.map((end) => end.end)).toEqual(["client", "client"]);
    expect(started()).toBe(2);
    // Both slots are free again.
    await freeReach(served, started, PLAYGROUND_LIMITS.maxConcurrent);
    // Nothing was reported: an aborted operation is not an error.
    expect(served.reported).toEqual([]);
  }, 20_000);
});

/**
 * POSTs a JSON body that trickles in: its first bytes at once, then one space every `everyMs`
 * until `totalMs` (a declared Content-Length, so the server waits for the rest). Resolves with
 * the status and when it came, from the start.
 */
const trickle = (
  served: Served,
  { everyMs, totalMs }: { readonly everyMs: number; readonly totalMs: number },
): Promise<{ readonly status: number; readonly at: number }> => {
  const head = JSON.stringify({ query: "{ __typename }" });
  const spaces = Math.floor(totalMs / everyMs);
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const request = httpRequest(`${served.origin}${PLAYGROUND_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/graphql-response+json",
        "content-length": String(head.length + spaces),
      },
    });
    sockets.push(request);
    let sent = 0;
    const timer = setInterval(() => {
      if (sent >= spaces || request.destroyed) {
        clearInterval(timer);
        return;
      }
      sent += 1;
      request.write(" ");
    }, everyMs);
    request.on("response", (response) => {
      clearInterval(timer);
      resolve({ status: response.statusCode ?? 0, at: performance.now() - t0 });
      response.resume();
      request.destroy();
    });
    request.on("error", (error) => {
      clearInterval(timer);
      reject(error);
    });
    request.write(head);
  });
};

/**
 * Sends `query` over a raw socket that never reads its answer: the server's writes back up once
 * the socket buffers are full.
 */
const stalledReader = (served: Served, query: string): Socket => {
  const { port } = new URL(served.origin);
  const body = JSON.stringify({ query });
  const socket = connect(Number(port), "127.0.0.1");
  sockets.push(socket);
  socket.pause();
  socket.write(
    [
      `POST ${PLAYGROUND_PATH} HTTP/1.1`,
      `host: 127.0.0.1:${port}`,
      "content-type: application/json",
      "accept: application/graphql-response+json",
      `content-length: ${String(Buffer.byteLength(body))}`,
      "",
      body,
    ].join("\r\n"),
  );
  return socket;
};

describe("the deadline covers the whole request", () => {
  it("answers a body that trickles in past the deadline with a 504 at the deadline", async () => {
    const { schema, started } = holding();
    const served = await open({ schema, playgroundDeadlineMs: DEADLINE_MS });
    const slow = { everyMs: 100, totalMs: DEADLINE_MS + 2000 };
    // As many as there are slots: they hold none, so a query sent beside them runs.
    const trickles = Array.from({ length: PLAYGROUND_LIMITS.maxConcurrent }, () =>
      trickle(served, slow),
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    expect((await post(served, { query: "{ __typename }" })).status).toBe(200);
    const [answer = { status: 0, at: 0 }] = await Promise.all(trickles);
    expect(answer.status).toBe(504);
    expect(answer.at).toBeGreaterThanOrEqual(DEADLINE_MS - 50);
    expect(answer.at).toBeLessThan(DEADLINE_MS + 600);
    expect(await freeSlots(served, started)).toBe(PLAYGROUND_LIMITS.maxConcurrent);
  }, 20_000);

  it("refuses a body that says it is too large before it comes in (413)", async () => {
    const served = await open();
    const { port } = new URL(served.origin);
    const socket = connect(Number(port), "127.0.0.1");
    sockets.push(socket);
    let received = "";
    socket.on("data", (data: Buffer) => {
      received += data.toString("latin1");
    });
    socket.write(
      `POST ${PLAYGROUND_PATH} HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\ncontent-type: application/json\r\ncontent-length: 1000000\r\n\r\n{`,
    );
    await until(() => (received.includes("\r\n\r\n") ? true : undefined), { timeoutMs: 2000 });
    expect(received).toMatch(/^HTTP\/1\.1 413 /);
  });

  it("closes the connection of a body still trickling in at the deadline, once the 504 is sent", async () => {
    const served = await open({ playgroundDeadlineMs: DEADLINE_MS });
    const { port } = new URL(served.origin);
    const head = JSON.stringify({ query: "{ __typename }" });
    const spaces = 100;
    const socket = connect(Number(port), "127.0.0.1");
    sockets.push(socket);
    socket.on("error", () => {});
    let received = "";
    let ended = false;
    socket.on("data", (data: Buffer) => {
      received += data.toString("latin1");
    });
    socket.on("close", () => {
      ended = true;
    });
    socket.write(
      [
        `POST ${PLAYGROUND_PATH} HTTP/1.1`,
        `host: 127.0.0.1:${port}`,
        "content-type: application/json",
        "accept: application/graphql-response+json",
        `content-length: ${String(head.length + spaces)}`,
        "",
        head,
      ].join("\r\n"),
    );
    let sent = 0;
    const timer = setInterval(() => {
      if (sent < spaces && !socket.destroyed) {
        sent += 1;
        socket.write(" ");
      }
    }, 100);
    try {
      await until(() => (received.includes("\r\n\r\n") ? true : undefined), {
        timeoutMs: DEADLINE_MS + 2000,
      });
    } finally {
      clearInterval(timer);
    }
    expect(received).toMatch(/^HTTP\/1\.1 504 /);
    expect(received.toLowerCase()).toContain("connection: close");
    // The rest of the body, then a second request on the same connection: never answered.
    const next = JSON.stringify({ query: "{ __typename }" });
    socket.write(
      [
        " ".repeat(spaces - sent),
        `POST ${PLAYGROUND_PATH} HTTP/1.1`,
        `host: 127.0.0.1:${port}`,
        "content-type: application/json",
        "accept: application/graphql-response+json",
        `content-length: ${String(next.length)}`,
        "",
        next,
      ].join("\r\n"),
    );
    await until(() => (ended ? true : undefined), {
      timeoutMs: 2000,
      message: "the connection was left open after the 504",
    });
    expect(received.match(/HTTP\/1\.1 \d{3}/g)).toEqual(["HTTP/1.1 504"]);
  }, 20_000);

  it("frees the slot of a client that stops reading a large answer, by the deadline", async () => {
    const { schema: held, started } = holding();
    // `big: description` is 16 MiB: more than the socket buffers hold
    // (loopback's grow to a few MiB), so the server's writes back up. The response cap is raised
    // above it, so only the deadline can end the answer.
    const big = "x".repeat(16 * 1024 * 1024);
    const schema = withResolver(
      held,
      "Page.description",
      (resolve) => (source, args, context, info) =>
        info.path.at(-1) === "big" ? big : resolve(source, args, context, info),
    );
    const served = await open({
      schema,
      playgroundMaxResponseBytes: 2 * big.length,
      playgroundDeadlineMs: DEADLINE_MS,
    });
    const t0 = performance.now();
    stalledReader(served, `query Big { page(slug: "relay") { big: description } }`);
    // The answer is being written: its slot is taken.
    await until(async () =>
      (await freeSlots(served, started)) === PLAYGROUND_LIMITS.maxConcurrent - 1 ? true : undefined,
    );
    expect(performance.now() - t0).toBeLessThan(DEADLINE_MS - 1000);
    await until(
      async () =>
        (await freeSlots(served, started)) === PLAYGROUND_LIMITS.maxConcurrent ? true : undefined,
      {
        timeoutMs: DEADLINE_MS + 3000,
        message: "the stalled reader's slot was never freed",
      },
    );
    expect(performance.now() - t0).toBeLessThan(DEADLINE_MS + 1500);
  }, 20_000);
});

describe("a saturated playground", () => {
  it("leaves the docs pages their normal time", async () => {
    const { schema, started } = holding();
    const served = await open({ schema });
    const render = async () => {
      const t0 = performance.now();
      const response = await fetch(`${served.origin}/docs/relay`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("Relay");
      return performance.now() - t0;
    };
    // Warm up, then the normal time.
    await render();
    const normal: Array<number> = [];
    for (let index = 0; index < 5; index += 1) {
      normal.push(await render());
    }
    for (let index = 0; index < PLAYGROUND_LIMITS.maxConcurrent; index += 1) {
      expect((await startHeld(served, started)).outcome).toBe("held");
    }
    expect((await post(served, { query: "{ __typename }" })).status).toBe(429);
    const saturated: Array<number> = [];
    for (let index = 0; index < 5; index += 1) {
      saturated.push(await render());
    }
    expect(median(saturated)).toBeLessThan(median(normal) * 2 + 50);
    // Still saturated: every operation was held the whole time.
    expect((await post(served, { query: "{ __typename }" })).status).toBe(429);
    process.stdout.write(
      `docs page /docs/relay: normal median ${median(normal).toFixed(1)} ms, saturated median ${median(saturated).toFixed(1)} ms\n`,
    );
  });
});
