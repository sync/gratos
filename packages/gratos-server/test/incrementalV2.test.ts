// graphql 17's incremental format beside the 2022 one (docs/plan.html D2): the Accept header picks
// the format once, in the core; the built-in executors run the matching graphql function; the core
// refuses (500) an incremental result whose first payload has the other format's shape; the error
// helpers read `completed[].errors`; and a field selected both deferred and not runs once. The
// wire shapes are checked against graphql 17.1's own output, run in the test on the same schema.
import {
  experimentalExecuteIncrementally,
  GraphQLError,
  legacyExecuteIncrementally,
  parse,
} from "graphql";
import type {
  ExecutionArgs,
  ExecutionResult,
  GraphQLSchema,
  SubsequentIncrementalExecutionResult,
} from "graphql";
import { describe, expect, it } from "vitest";

import { abortKindOf } from "../src/core/abortReason.ts";
import { negotiate } from "../src/core/http.ts";
import {
  createServer,
  incremental,
  mapPayloadErrors,
  maskErrors,
  payloadErrors,
  reportErrors,
  signalOf,
} from "../src/index.ts";
import type { ExecutorResult, IncrementalFormat, Logger, Plugin } from "../src/index.ts";
import { flush, gate, gql, post } from "./support/http.ts";
import { makeSchema } from "./support/schema.ts";
import { parsePayload, readMultipart, readUntil } from "./support/stream.ts";
import type { WirePayload } from "./support/stream.ts";

const V02 = "multipart/mixed; incrementalSpec=v0.2";
const LEGACY = "multipart/mixed; deferSpec=20220824";
const V02_TYPE = 'multipart/mixed; boundary="-"; incrementalSpec=v0.2';
const LEGACY_TYPE = 'multipart/mixed; boundary="-"; deferSpec=20220824';
/** Apollo Client 4's Accept for graphql 17's format, with its JSON fallbacks. */
const V02_ACCEPT =
  "multipart/mixed;incrementalSpec=v0.2,application/graphql-response+json,application/json;q=0.9";

const SDL = `
  type Item { id: ID! name: String }
  type Query {
    hello: String
    counted: String
    slow: String
    failsNonNull: String!
    list: [Int]
    items: [Item]
    watched: [Int]
  }
`;

const fixture = () => {
  const calls = { counted: 0 };
  const hold = gate();
  // A list source whose close is observable: one item, then a pull only return() ends.
  const watched = { returns: 0 };
  const schema = makeSchema(SDL, {
    Query: {
      hello: () => "world",
      counted: () => {
        calls.counted += 1;
        return "once";
      },
      slow: async () => {
        await hold.promise;
        return "slow";
      },
      failsNonNull: async () => {
        await Promise.resolve();
        throw new Error("secret non-null failure");
      },
      async *list() {
        yield 1;
        yield 2;
        yield 3;
      },
      items: () => [
        { id: "1", name: "one" },
        { id: "2", name: "two" },
      ],
      watched: () => {
        const release = Promise.withResolvers<IteratorResult<number>>();
        let pulls = 0;
        return {
          [Symbol.asyncIterator]: () => ({
            next: () => {
              pulls += 1;
              return pulls === 1 ? Promise.resolve({ done: false, value: 1 }) : release.promise;
            },
            return: () => {
              watched.returns += 1;
              release.resolve({ done: true, value: undefined });
              return Promise.resolve({ done: true, value: undefined });
            },
          }),
        };
      },
    },
  });
  return { schema, calls, hold, watched };
};

/** A payload as it travels on the wire: serialized (GraphQLError's toJSON included), then parsed. */
const wire = (payload: ExecutionResult | SubsequentIncrementalExecutionResult): WirePayload =>
  parsePayload(JSON.stringify(payload));

/** Every payload graphql itself produces for `query` on `schema`, as JSON (what goes on the wire). */
const ownOutput = async (
  run: typeof experimentalExecuteIncrementally | typeof legacyExecuteIncrementally,
  schema: GraphQLSchema,
  query: string,
): Promise<Array<WirePayload>> => {
  const result = await run({ schema, document: parse(query) });
  const payloads: Array<ExecutionResult | SubsequentIncrementalExecutionResult> = [];
  if ("initialResult" in result) {
    payloads.push(result.initialResult);
    for await (const payload of result.subsequentResults) {
      payloads.push(payload);
    }
  } else {
    payloads.push(result);
  }
  return payloads.map(wire);
};

/** Sends `query` with `accept` and reads the whole multipart body. */
const sendDeferred = async (
  query: string,
  accept: string | null,
  plugins: ReadonlyArray<Plugin> = [incremental()],
) => {
  const { schema, calls } = fixture();
  const server = createServer({ schema, plugins });
  const response = await server.handle(post({ query }, { accept }));
  const text = await response.text();
  return { response, text, calls, schema: server.control.schema() };
};

const hasPending = (part: unknown): boolean =>
  typeof part === "object" && part !== null && "pending" in part;

describe("negotiating the incremental format", () => {
  it.each<[string, string | null, IncrementalFormat | undefined]>([
    ["incrementalSpec=v0.2", V02, "incrementalSpec=v0.2"],
    [
      "incrementalSpec=v0.2, quoted",
      'multipart/mixed;incrementalSpec="v0.2"',
      "incrementalSpec=v0.2",
    ],
    [
      "incrementalSpec=v0.2 with the boundary",
      'multipart/mixed; boundary="-"; incrementalSpec=v0.2',
      "incrementalSpec=v0.2",
    ],
    ["Apollo Client 4's Accept", V02_ACCEPT, "incrementalSpec=v0.2"],
    [
      "the docs app's Accept (apps/docs/app/relay/fetchGraphQL.ts)",
      "multipart/mixed; incrementalSpec=v0.2, multipart/mixed; deferSpec=20220824; q=0.9, application/graphql-response+json, application/json",
      "incrementalSpec=v0.2",
    ],
    ["deferSpec=20220824", LEGACY, "deferSpec=20220824"],
    ["a bare multipart/mixed", "multipart/mixed", "deferSpec=20220824"],
    ["multipart/*", "multipart/*", "deferSpec=20220824"],
    ["a wildcard", "*/*", "deferSpec=20220824"],
    ["no Accept header", null, "deferSpec=20220824"],
    ["an empty Accept header", "", "deferSpec=20220824"],
    ["both, the 2022 one at a lower quality", `${LEGACY};q=0.5, ${V02}`, "incrementalSpec=v0.2"],
    ["both, the new one at a lower quality", `${LEGACY}, ${V02};q=0.5`, "deferSpec=20220824"],
    [
      "both at the same quality (the 2022 one is the default)",
      `${V02}, ${LEGACY}`,
      "deferSpec=20220824",
    ],
    [
      "q=0 on the new one, beside a bare range",
      `${V02};q=0, multipart/mixed`,
      "deferSpec=20220824",
    ],
    // A range that names neither format never selects graphql 17's: with the 2022 one refused
    // and no range naming incrementalSpec=v0.2, no multipart format is negotiated.
    ["q=0 on the 2022 one, beside a bare range", `${LEGACY};q=0, multipart/mixed`, undefined],
    ["q=0 on the 2022 one, beside multipart/*", `${LEGACY};q=0, multipart/*`, undefined],
    ["q=0 on the 2022 one, beside a wildcard", `${LEGACY};q=0, */*`, undefined],
    [
      "q=0 on the 2022 one as multipart/*, beside a wildcard",
      "multipart/*;deferSpec=20220824;q=0, */*",
      undefined,
    ],
    ["q=0 on the 2022 one, beside the new one", `${LEGACY};q=0, ${V02}`, "incrementalSpec=v0.2"],
    // graphql 17's quality comes only from the ranges that name incrementalSpec=v0.2: a more
    // specific bare range does not raise it above what the client gave it.
    [
      "the new one at a low quality as multipart/*, beside a bare range at a higher one",
      "multipart/*;incrementalSpec=v0.2;q=0.2, multipart/mixed;deferSpec=20220824;q=0.5, multipart/mixed;q=0.8",
      "deferSpec=20220824",
    ],
    ["q=0 on the new one alone, with JSON", `${V02};q=0, application/json`, undefined],
    ["q=0 on both, beside a wildcard", `${LEGACY};q=0, ${V02};q=0, */*`, undefined],
    [
      "an unknown incrementalSpec, with JSON",
      "multipart/mixed;incrementalSpec=v0.3, application/json",
      undefined,
    ],
    [
      "a range that names both formats, with JSON",
      "multipart/mixed;deferSpec=20220824;incrementalSpec=v0.2, application/json",
      undefined,
    ],
  ])("%s: %s", (_name, accept, format) => {
    expect(negotiate(accept)?.multipart).toBe(format);
  });

  it("an unknown incrementalSpec alone accepts nothing: a 406", async () => {
    expect(negotiate("multipart/mixed;incrementalSpec=v0.3")).toBeUndefined();
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const sent = await gql(server, "{ hello ... @defer { list } }", {
      accept: "multipart/mixed;incrementalSpec=v0.3",
    });
    expect(sent.status).toBe(406);
    expect(sent.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });

  it("answers a repeated Accept the same, from a cache the client cannot grow without bound", () => {
    const accept = "application/graphql-response+json, multipart/mixed;incrementalSpec=v0.2";
    const first = negotiate(accept);
    expect(first?.multipart).toBe("incrementalSpec=v0.2");
    // The second answer is the cached one.
    expect(negotiate(accept)).toBe(first);
    // Values past 256 characters are read each time, never cached, and still read right.
    const long = `${accept}, ${"text/plain;q=0.1, ".repeat(20)}`;
    expect(long.length).toBeGreaterThan(256);
    expect(negotiate(long)).toEqual(first);
    expect(negotiate(long)).not.toBe(negotiate(long));
    // More distinct values than the cache holds: every one still reads right.
    for (let i = 0; i < 300; i++) {
      expect(negotiate(`application/json;q=0.${String((i % 9) + 1)}, x/${String(i)}`)?.json).toBe(
        "application/json",
      );
    }
    // The first value was the oldest of more than 128: it was dropped, and is read again.
    const again = negotiate(accept);
    expect(again).toEqual(first);
    expect(again).not.toBe(first);
  });

  it("an unknown incrementalSpec beside JSON: a plain query is JSON, a deferred one a 406", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const accept = "multipart/mixed;incrementalSpec=v0.3, application/json";
    expect((await gql(server, "{ hello }", { accept })).body).toEqual({ data: { hello: "world" } });
    const deferred = await gql(server, "{ hello ... @defer { list } }", { accept });
    expect(deferred.status).toBe(406);
    expect(deferred.error?.message).toBe(
      "This operation uses @defer or @stream, which needs Accept: multipart/mixed.",
    );
  });

  it.each<[string | null, string]>([
    [V02, V02_TYPE],
    [V02_ACCEPT, V02_TYPE],
    [`${LEGACY};q=0.5, ${V02}`, V02_TYPE],
    [LEGACY, LEGACY_TYPE],
    ["multipart/mixed", LEGACY_TYPE],
    ["*/*", LEGACY_TYPE],
    [null, LEGACY_TYPE],
    [`${V02};q=0, multipart/mixed`, LEGACY_TYPE],
  ])("Accept %s: the Content-Type is %s, and the body is in that format", async (accept, type) => {
    const { response, text } = await sendDeferred("{ hello ... @defer { list } }", accept);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(type);
    const parts = readMultipart(text);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(hasPending(parts[0])).toBe(type === V02_TYPE);
  });

  it.each([
    [V02, V02_TYPE],
    [LEGACY, LEGACY_TYPE],
  ])(
    "a multipart-only client (%s) gets a single result as one part, typed as negotiated",
    async (accept, type) => {
      const { response, text } = await sendDeferred("{ hello }", accept);
      expect(response.headers.get("content-type")).toBe(type);
      expect(readMultipart(text)).toEqual([{ data: { hello: "world" }, hasNext: false }]);
    },
  );
});

/**
 * An executor that always answers in one format, whatever was negotiated, recording each close
 * of its incremental results.
 */
const fixedFormat = (
  run: typeof legacyExecuteIncrementally | typeof experimentalExecuteIncrementally,
  closes: { count: number },
): Plugin => ({
  onExecute: (_input, args: ExecutionArgs) => async (): Promise<ExecutorResult> => {
    const result = await run(args);
    if (!("initialResult" in result)) {
      return result;
    }
    const { subsequentResults } = result;
    const close = subsequentResults.return.bind(subsequentResults);
    // The core closes an unsent result through return(): counted, then passed on.
    Object.assign(subsequentResults, {
      return: () => {
        closes.count += 1;
        return close();
      },
    });
    return result;
  },
});

/** A logger that keeps what it is given. */
const recordingLogger = (): Logger & { readonly errors: Array<string> } => {
  const errors: Array<string> = [];
  return {
    errors,
    warn: () => undefined,
    error: (message) => {
      errors.push(message);
    },
  };
};

describe("an executor written for one format", () => {
  it.each([
    ["deferSpec=20220824", LEGACY, LEGACY_TYPE],
    ["multipart/mixed (the 2022 default)", "multipart/mixed", LEGACY_TYPE],
  ])("returning the 2022 shape is served under %s", async (_name, accept, type) => {
    const { schema } = fixture();
    const closes = { count: 0 };
    const server = createServer({
      schema,
      // First: the first claim wins.
      plugins: [fixedFormat(legacyExecuteIncrementally, closes), incremental()],
    });
    const response = await server.handle(
      post({ query: "{ hello ... @defer { list } }" }, { accept }),
    );
    expect(response.headers.get("content-type")).toBe(type);
    expect(readMultipart(await response.text())).toEqual(
      await ownOutput(
        legacyExecuteIncrementally,
        server.control.schema(),
        "{ hello ... @defer { list } }",
      ),
    );
  });

  it("returning the 2022 shape under incrementalSpec=v0.2 is a 500, with its sources closed", async () => {
    const { schema, watched, hold } = fixture();
    const closes = { count: 0 };
    const logger = recordingLogger();
    const server = createServer({
      schema,
      // First: the first claim wins.
      plugins: [fixedFormat(legacyExecuteIncrementally, closes), incremental()],
      logger,
    });
    const request = post(
      { query: "{ hello watched @stream(initialCount: 1) ... @defer { slow } }" },
      { accept: V02_ACCEPT },
    );
    const sent = await server.handle(request);
    expect(sent.status).toBe(500);
    expect(sent.headers.get("content-type")).toBe(
      "application/graphql-response+json; charset=utf-8",
    );
    expect(await sent.json()).toEqual({
      errors: [{ message: "Unexpected error.", extensions: { http: { status: 500 } } }],
    });
    // Closed as an unsent result: the core signal aborted first, then return(), which closed the
    // @stream source.
    expect(closes.count).toBe(1);
    expect(watched.returns).toBe(1);
    expect(abortKindOf(signalOf(request)?.reason)).toBe("unsent");
    expect(logger.errors).toEqual([
      "gratos-server: an executor returned incremental results in another format than the negotiated incrementalSpec=v0.2.",
    ]);
    hold.resolve();
  });

  it("returning the 2022 shape to a client that accepts the new format and SSE, no JSON, is a 500 too, as JSON", async () => {
    const { schema } = fixture();
    const closes = { count: 0 };
    const server = createServer({
      schema,
      // First: the first claim wins.
      plugins: [fixedFormat(legacyExecuteIncrementally, closes), incremental()],
      logger: recordingLogger(),
    });
    const request = post(
      { query: "{ hello ... @defer { list } }" },
      { accept: `${V02}, text/event-stream` },
    );
    const sent = await server.handle(request);
    // Not a 200 SSE error event: like a transport error, the 500 is JSON for every client.
    expect(sent.status).toBe(500);
    expect(sent.headers.get("content-type")).toBe(
      "application/graphql-response+json; charset=utf-8",
    );
    expect(await sent.json()).toEqual({
      errors: [{ message: "Unexpected error.", extensions: { http: { status: 500 } } }],
    });
    expect(closes.count).toBe(1);
    expect(abortKindOf(signalOf(request)?.reason)).toBe("unsent");
  });

  it("returning the other shape to a server whose logger throws still closes the result and answers the JSON 500", async () => {
    const { schema, watched } = fixture();
    const closes = { count: 0 };
    const server = createServer({
      schema,
      // First: the first claim wins.
      plugins: [fixedFormat(legacyExecuteIncrementally, closes), incremental()],
      logger: {
        warn: () => undefined,
        error: () => {
          throw new Error("logger failed");
        },
      },
    });
    const sent = await server.handle(
      post({ query: "{ hello watched @stream(initialCount: 1) }" }, { accept: V02_ACCEPT }),
    );
    expect(sent.status).toBe(500);
    expect(await sent.json()).toEqual({
      errors: [{ message: "Unexpected error.", extensions: { http: { status: 500 } } }],
    });
    expect(closes.count).toBe(1);
    expect(watched.returns).toBe(1);
  });

  it("returning graphql 17's shape under deferSpec=20220824 is a 500 too", async () => {
    const { schema } = fixture();
    const closes = { count: 0 };
    const server = createServer({
      schema,
      // First: the first claim wins.
      plugins: [fixedFormat(experimentalExecuteIncrementally, closes), incremental()],
      logger: recordingLogger(),
    });
    const sent = await gql(server, "{ hello ... @defer { list } }", { accept: LEGACY });
    expect(sent.status).toBe(500);
    expect(closes.count).toBe(1);
  });

  it.each([
    [V02_ACCEPT, "application/graphql-response+json; charset=utf-8"],
    [LEGACY, LEGACY_TYPE],
    [V02, V02_TYPE],
  ])("answering a query with nothing deferred is served under %s", async (accept, type) => {
    const { schema } = fixture();
    const closes = { count: 0 };
    const server = createServer({
      schema,
      // First: the first claim wins.
      plugins: [fixedFormat(legacyExecuteIncrementally, closes), incremental()],
    });
    // Nothing deferred at run time: the 2022 executor answers with one result, the same in both
    // formats, which is not checked.
    const response = await server.handle(
      post({ query: "{ hello ... @defer(if: false) { list } }" }, { accept }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(type);
    const text = await response.text();
    const result = type.startsWith("multipart") ? readMultipart(text)[0] : JSON.parse(text);
    expect(result).toMatchObject({ data: { hello: "world", list: [1, 2, 3] } });
  });
});

describe("graphql 17's format on the wire (incrementalSpec=v0.2)", () => {
  it.each([
    ["@defer", '{ hello ... @defer(label: "later") { items { id name } } }'],
    ["@stream", '{ list @stream(initialCount: 1, label: "rest") }'],
    [
      "@defer inside @stream",
      '{ items @stream(initialCount: 0, label: "items") { id ... @defer(label: "name") { name } } }',
    ],
  ])("a %s response is graphql 17.1's own output, framed", async (_name, query) => {
    const { response, text, schema } = await sendDeferred(query, V02);
    expect(response.headers.get("content-type")).toBe(V02_TYPE);
    // Split on CRLF, so the snapshot records the framing too.
    expect(text.split("\r\n")).toMatchSnapshot();
    expect(readMultipart(text)).toEqual(
      await ownOutput(experimentalExecuteIncrementally, schema, query),
    );
  });

  it("runs a field selected both deferred and not once (the 2022 format runs it twice)", async () => {
    const query = "{ counted ... @defer { counted hello } }";
    const v02 = await sendDeferred(query, V02);
    expect(v02.calls.counted).toBe(1);
    const parts = readMultipart(v02.text);
    expect(parts).toEqual(await ownOutput(experimentalExecuteIncrementally, v02.schema, query));
    // The deferred payload holds only what the initial one did not.
    expect(parts[1]).toEqual({
      hasNext: false,
      incremental: [{ id: "0", data: { hello: "world" } }],
      completed: [{ id: "0" }],
    });
    const legacy = await sendDeferred(query, LEGACY);
    expect(legacy.calls.counted).toBe(2);
  });

  it.each([
    ["incrementalSpec=v0.2", V02, experimentalExecuteIncrementally],
    ["deferSpec=20220824", LEGACY, legacyExecuteIncrementally],
  ] as const)(
    "a result hook that rebuilds the initial payload from its data, errors and extensions keeps graphql 17's pending (%s)",
    async (_name, accept, run) => {
      const query = '{ hello ... @defer(label: "later") { items { id name } } }';
      let first = true;
      const { text, schema } = await sendDeferred(query, accept, [
        incremental(),
        {
          // Rebuilds the initial payload with only the members every result has: pending is left
          // out. Later payloads pass through.
          onResult: (payload) => {
            if (!first) {
              return undefined;
            }
            first = false;
            const rebuilt: ExecutionResult = {
              extensions: { ...payload.extensions, rebuilt: true },
            };
            if (payload.data !== undefined) {
              rebuilt.data = payload.data;
            }
            if (payload.errors !== undefined) {
              rebuilt.errors = payload.errors;
            }
            return rebuilt;
          },
        },
      ]);
      const own = await ownOutput(run, schema, query);
      expect(own.some(hasPending)).toBe(accept === V02);
      // graphql's own output, the initial payload with the hook's extensions.
      expect(readMultipart(text)).toEqual(
        own.map((payload, index) =>
          index === 0 ? { ...payload, extensions: { rebuilt: true } } : payload,
        ),
      );
    },
  );

  it("a result hook that leaves out a later payload's incremental sends it without them", async () => {
    const query = '{ hello ... @defer(label: "later") { items { id name } } }';
    const { text } = await sendDeferred(query, V02, [
      incremental(),
      {
        // Redacts the deferred data: the core must not put it back.
        onResult: (payload) =>
          "incremental" in payload ? { extensions: { redacted: true } } : undefined,
      },
    ]);
    const parts = readMultipart(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts.slice(1)) {
      expect(part).not.toHaveProperty("incremental");
    }
    expect(text).not.toContain('"items"');
  });

  it("masks a failed deferred fragment's error in completed[].errors, and reports it once, unmasked", async () => {
    const reported: Array<GraphQLError> = [];
    const query =
      '{ hello ... @defer(label: "fails") { failsNonNull } ... @defer(label: "ok") { list } }';
    const { text, schema } = await sendDeferred(query, V02, [
      incremental(),
      reportErrors((error) => {
        reported.push(error);
      }),
      maskErrors(),
    ]);
    const parts = readMultipart(text);
    // graphql's own output, with the error's message masked.
    const own = await ownOutput(experimentalExecuteIncrementally, schema, query);
    expect(JSON.stringify(parts)).toBe(
      JSON.stringify(own).replace("secret non-null failure", "Unexpected error."),
    );
    // The failed fragment comes as a payload with `completed` and no `incremental`.
    const failed = parts.find((part) => "completed" in part && !("incremental" in part));
    expect(failed).toMatchObject({
      completed: [
        {
          id: "0",
          errors: [{ message: "Unexpected error.", path: ["failsNonNull"] }],
        },
      ],
    });
    expect(text).not.toContain("secret");
    expect(reported.map((error) => error.message)).toEqual(["secret non-null failure"]);
  });
});

describe("payloadErrors and mapPayloadErrors on graphql 17's format", () => {
  const inIncremental = new GraphQLError("in incremental");
  const inCompleted = new GraphQLError("in completed");
  const own = new GraphQLError("own");
  const payload: ExecutionResult = Object.assign(
    { errors: [own] },
    {
      incremental: [{ id: "0", data: { a: null }, errors: [inIncremental] }],
      completed: [{ id: "1", errors: [inCompleted] }, { id: "0" }],
      hasNext: true,
    },
  );
  // A payload in graphql 17's format that only reports a failure (its type shares only
  // `extensions` with ExecutionResult, which is what onResult receives).
  const completedOnly: SubsequentIncrementalExecutionResult = {
    completed: [{ id: "1", errors: [inCompleted] }],
    hasNext: false,
  };

  it("reads the payload's own errors, then each incremental entry's, then each completed entry's", () => {
    expect(payloadErrors(payload)).toEqual([own, inIncremental, inCompleted]);
  });

  it("reads a payload that has completed and no incremental", () => {
    expect(payloadErrors(completedOnly)).toEqual([inCompleted]);
  });

  it("maps completed errors too, keeping every other field, and returns the same payload when nothing changes", () => {
    expect(mapPayloadErrors(payload, (error) => error)).toBe(payload);
    const renamed = mapPayloadErrors(
      completedOnly,
      (error) => new GraphQLError(`mapped ${error.message}`),
    );
    expect(renamed).not.toBe(completedOnly);
    expect(wire(renamed)).toEqual({
      completed: [{ id: "1", errors: [{ message: "mapped in completed" }] }],
      hasNext: false,
    });
    const onlyCompleted = mapPayloadErrors(payload, (error) =>
      error === inCompleted ? new GraphQLError("masked") : error,
    );
    expect(payloadErrors(onlyCompleted).map((error) => error.message)).toEqual([
      "own",
      "in incremental",
      "masked",
    ]);
    // The incremental list is untouched, so it is the same list.
    expect(
      "incremental" in onlyCompleted && "incremental" in payload && onlyCompleted.incremental,
    ).toBe("incremental" in payload ? payload.incremental : undefined);
  });
});

describe("aborts on graphql 17's format", () => {
  it("a client that cancels after the initial payload closes the @stream source, and no later payload reaches the result hooks", async () => {
    const { schema, hold, watched } = fixture();
    const reported: Array<GraphQLError> = [];
    const seen: Array<unknown> = [];
    const server = createServer({
      schema,
      plugins: [
        incremental(),
        reportErrors((error) => {
          reported.push(error);
        }),
        {
          onResult: (payload) => {
            seen.push(payload);
          },
        },
      ],
    });
    const request = post(
      { query: "{ hello watched @stream(initialCount: 1) ... @defer { slow } }" },
      { accept: V02 },
    );
    const response = await server.handle(request);
    expect(response.headers.get("content-type")).toBe(V02_TYPE);
    const body = response.body;
    if (body === null) {
      throw new Error("no body");
    }
    const { text, reader } = await readUntil(body, (sofar) => readMultipart(sofar).length === 1);
    expect(readMultipart(text)).toEqual([
      {
        data: { hello: "world", watched: [1] },
        pending: [
          { id: "0", path: [] },
          { id: "1", path: ["watched"] },
        ],
        hasNext: true,
      },
    ]);
    await reader.cancel();
    expect(signalOf(request)?.aborted).toBe(true);
    expect(abortKindOf(signalOf(request)?.reason)).toBe("client");
    // graphql-js closed the @stream source from its listener on the core signal.
    expect(watched.returns).toBe(1);
    hold.resolve();
    await flush();
    expect(seen).toHaveLength(1);
    expect(reported).toEqual([]);
  });

  it("a result hook that throws on a subsequent payload fails the stream and stops the work", async () => {
    const { schema, watched } = fixture();
    const logger = recordingLogger();
    const server = createServer({
      schema,
      plugins: [
        incremental(),
        {
          onResult: (payload) => {
            if ("incremental" in payload) {
              throw new Error("result hook failed");
            }
            return undefined;
          },
        },
      ],
      logger,
    });
    const request = post({ query: "{ hello watched @stream(initialCount: 0) }" }, { accept: V02 });
    const response = await server.handle(request);
    await expect(response.text()).rejects.toThrow("result hook failed");
    expect(abortKindOf(signalOf(request)?.reason)).toBe("stream");
    expect(watched.returns).toBe(1);
    expect(logger.errors).toEqual(["gratos-server: a result hook failed on a streamed payload."]);
  });
});
