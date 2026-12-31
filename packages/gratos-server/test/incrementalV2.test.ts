// How the core negotiates the incremental format (docs/plan.html D2, "gqqql"), and that format on the
// wire: a field selected both deferred and not runs once, the error helpers read
// `completed[].errors`, and an abort closes what the work holds. test/comparison.test.ts compares
// the merged results with graphql-js's.
import { describe, expect, it } from "vitest";

import { abortKindOf } from "../src/core/abortReason.ts";
import { negotiate } from "../src/core/http.ts";
import type { MultipartFormat } from "../src/core/http.ts";
import {
  createServer,
  GqlError,
  incremental,
  mapPayloadErrors,
  maskErrors,
  payloadErrors,
  reportErrors,
  signalOf,
} from "../src/index.ts";
import type { GqlResult, GqlResultError, IncrementalPayload } from "../src/index.ts";
import { flush, gql, post } from "./support/http.ts";
import {
  heldQuery,
  incrementalRequest,
  observeResults,
  readInitial,
  watchedList,
  recordingLogger,
} from "./support/incremental.ts";
import { makeSchema } from "./support/schema.ts";
import { readMultipart, readMultipartJson } from "./support/stream.ts";

const V02 = "multipart/mixed; incrementalSpec=v0.2";
/** The format of graphql 17.0.0-alpha.2, which Gratos 0.10 still had. */
const LEGACY = "multipart/mixed; deferSpec=20220824";
const V02_TYPE = 'multipart/mixed; boundary="-"; incrementalSpec=v0.2';
const V02_SPEC = "incrementalSpec=v0.2";
/** Apollo Client 4's Accept for GraphQL's incremental format, with its JSON fallbacks. */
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

/** What a fragment or stream that a failure beside it ended completes with. */
const DROPPED = {
  message: "Not finished: a failure in the same object ended it.",
  extensions: { code: "DEFERRED_DROPPED" },
};

const fixture = () => {
  const calls = { counted: 0 };
  const { hold, fields } = heldQuery();
  const watched = { returns: 0 };
  const schema = makeSchema(SDL, {
    Query: {
      ...fields,
      counted: () => {
        calls.counted += 1;
        return "once";
      },
      failsNonNull: async () => {
        await Promise.resolve();
        throw new Error("secret non-null failure");
      },
      watched: () => watchedList(watched),
    },
  });
  return { schema, calls, hold, watched };
};

const sendDeferred = incrementalRequest(fixture);

const hasPending = (part: unknown): boolean =>
  typeof part === "object" && part !== null && "pending" in part;

describe("negotiating the incremental format", () => {
  it.each<[string, string | null, MultipartFormat | undefined]>([
    ["incrementalSpec=v0.2", V02, V02_SPEC],
    ["incrementalSpec=v0.2, quoted", 'multipart/mixed;incrementalSpec="v0.2"', V02_SPEC],
    ["with the boundary", 'multipart/mixed; boundary="-"; incrementalSpec=v0.2', V02_SPEC],
    ["Apollo Client 4's Accept", V02_ACCEPT, V02_SPEC],
    ["a bare multipart/mixed", "multipart/mixed", V02_SPEC],
    ["multipart/*", "multipart/*", V02_SPEC],
    ["a wildcard", "*/*", V02_SPEC],
    ["no Accept header", null, V02_SPEC],
    ["an empty Accept header", "", V02_SPEC],
    // The exact range is the more specific: its q=0 refuses what the bare range allows.
    ["q=0 on it, beside a bare range", `${V02};q=0, multipart/mixed`, undefined],
    ["q=0 on it, beside a wildcard", `${V02};q=0, */*`, undefined],
    ["q=0 on it, with JSON", `${V02};q=0, application/json`, undefined],
    ["the 2022 format, with JSON", `${LEGACY}, application/json`, undefined],
    ["the 2022 format, beside it", `${LEGACY}, ${V02};q=0.5`, V02_SPEC],
    ["the 2022 format refused, beside a wildcard", `${LEGACY};q=0, */*`, V02_SPEC],
    [
      "an unknown incrementalSpec, with JSON",
      "multipart/mixed;incrementalSpec=v0.3, application/json",
      undefined,
    ],
  ])("%s: %s", (_name, accept, format) => {
    expect(negotiate(accept)?.multipart).toBe(format);
  });

  it.each([LEGACY, "multipart/mixed;deferSpec=20220824,application/json"])(
    "a client of the 2022 format alone gets a 406 for a query that defers, and its work stops (%s)",
    async (accept) => {
      const { schema, hold, watched } = fixture();
      const server = createServer({ schema, plugins: [incremental()] });
      const query = "{ hello watched @stream(initialCount: 1) ... @defer { slow } }";
      const sent = await gql(server, query, { accept });
      expect(sent.status).toBe(406);
      expect(sent.body?.data).toBeUndefined();
      expect(watched.returns).toBe(accept === LEGACY ? 0 : 1);
      hold.resolve();
    },
  );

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
    ["multipart/mixed", V02_TYPE],
    ["*/*", V02_TYPE],
    [null, V02_TYPE],
  ])("Accept %s: the Content-Type is %s, and the body is in that format", async (accept, type) => {
    const { response, text } = await sendDeferred("{ hello ... @defer { list } }", accept);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(type);
    const parts = readMultipart(text);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(hasPending(parts[0])).toBe(true);
  });

  it("a multipart-only client gets a single result as one part, typed as negotiated", async () => {
    const { response, text } = await sendDeferred("{ hello }", V02);
    expect(response.headers.get("content-type")).toBe(V02_TYPE);
    expect(readMultipart(text)).toEqual([{ data: { hello: "world" }, hasNext: false }]);
  });
});

describe("GraphQL's incremental format on the wire (incrementalSpec=v0.2)", () => {
  it.each([
    ["@defer", '{ hello ... @defer(label: "later") { items { id name } } }'],
    ["@stream", '{ list @stream(initialCount: 1, label: "rest") }'],
    [
      "@defer inside @stream",
      '{ items @stream(initialCount: 0, label: "items") { id ... @defer(label: "name") { name } } }',
    ],
  ])("a %s response matches its recorded snapshot", async (_name, query) => {
    const { response, text } = await sendDeferred(query, V02);
    expect(response.headers.get("content-type")).toBe(V02_TYPE);
    // Split on CRLF, so the snapshot records the framing too.
    expect(text.split("\r\n")).toMatchSnapshot();
  });

  it("runs a field selected both deferred and not once", async () => {
    const query = "{ counted ... @defer { counted hello } }";
    const v02 = await sendDeferred(query, V02);
    expect(v02.calls.counted).toBe(1);
    const parts = readMultipart(v02.text);
    // The deferred payload holds only what the initial one did not.
    expect(parts[1]).toEqual({
      hasNext: false,
      incremental: [{ id: "0", data: { hello: "world" } }],
      completed: [{ id: "0" }],
    });
  });

  it("a result hook that rebuilds the initial payload from its data, errors and extensions keeps pending", async () => {
    let first = true;
    const { text } = await sendDeferred(
      '{ hello ... @defer(label: "later") { items { id } } }',
      V02,
      [
        incremental(),
        {
          // Rebuilds the initial payload with only the members every result has: pending is left
          // out. Later payloads pass through.
          onResult: (payload) => {
            if (!first) {
              return undefined;
            }
            first = false;
            return { extensions: { rebuilt: true }, data: payload.data };
          },
        },
      ],
    );
    expect(readMultipart(text)).toEqual([
      {
        data: { hello: "world" },
        extensions: { rebuilt: true },
        pending: [{ id: "0", path: [], label: "later" }],
        hasNext: true,
      },
      {
        incremental: [{ id: "0", data: { items: [{ id: "1" }, { id: "2" }] } }],
        completed: [{ id: "0" }],
        hasNext: false,
      },
    ]);
  });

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
    const reported: Array<GqlResultError> = [];
    const query =
      '{ hello ... @defer(label: "fails") { failsNonNull } ... @defer(label: "ok") { list } }';
    const { text } = await sendDeferred(query, V02, [
      incremental(),
      reportErrors((error) => {
        reported.push(error);
      }),
      maskErrors(),
    ]);
    const parts = readMultipart(text);
    // The failed fragment comes as a payload with `completed` and no `incremental`.
    const failed = parts.find((part) => "completed" in part && !("incremental" in part));
    expect(failed).toMatchObject({
      completed: [
        {
          id: "0",
          errors: [{ message: "Unexpected error.", path: ["failsNonNull"] }],
        },
        // It fails the object they share, so the other fragment ends with it, without its data.
        { id: "1", errors: [DROPPED] },
      ],
    });
    expect(text).not.toContain("secret");
    expect(reported.map((error) => error.message)).toEqual([
      "secret non-null failure",
      DROPPED.message,
    ]);
  });
});

/**
 * Runs `query` on an object whose `must` fails and whose `later` never settles: the body, and the
 * errors each announced label completed with, as a result hook reads them.
 */
const failBeside = async (query: string, accept = V02) => {
  const never = Promise.withResolvers<string>();
  const labels = new Map<string, string | undefined>();
  const completed: Record<string, ReadonlyArray<GqlResultError> | undefined> = {};
  const read = (payload: IncrementalPayload): undefined => {
    for (const { id, label } of payload.pending ?? []) {
      labels.set(id, label);
    }
    for (const { id, errors } of payload.completed ?? []) {
      completed[labels.get(id) ?? id] = errors;
    }
  };
  const server = createServer({
    schema: makeSchema(
      `type Item { id: ID must: Int! later: String nested: Item }
       type Query { one: Item list: [Int] }`,
      {
        Query: { one: () => ({ id: "1" }), list: () => [1, 2] },
        Item: {
          must: () => flush().then(() => null),
          later: () => never.promise,
          nested: () => ({ id: "2" }),
        },
      },
    ),
    plugins: [incremental(), { onResult: read }],
  });
  const response = await server.handle(post({ query }, { accept }));
  return { text: await response.text(), completed };
};

describe("what a failure ends beside it", () => {
  const failed = [expect.objectContaining({ path: ["one", "must"] })];

  it("completes a fragment beside the failed one with an error", async () => {
    const { completed } = await failBeside(
      '{ one { id ... @defer(label: "F") { must } ... @defer(label: "D") { later } } }',
    );
    expect(completed).toEqual({ F: failed, D: [DROPPED] });
  });

  it.each([
    [
      "ran at two objects",
      `{ one { id nested { id } }
         ... @defer(label: "F") { one { must } }
         ... @defer(label: "D") { one { later nested { later } } } }`,
    ],
    [
      "shares a field with the failed one",
      `{ one { id }
         ... @defer(label: "F") { one { must shared: id } }
         ... @defer(label: "D") { one { shared: id later nested { id later } } } }`,
    ],
  ])("does so once for a fragment that %s", async (_which, query) => {
    const { completed } = await failBeside(query);
    expect(completed).toEqual({ F: failed, D: [DROPPED] });
  });

  it("makes the error anew for each response, so a hook that changes it changes no other", async () => {
    const query = '{ one { id ... @defer(label: "F") { must } ... @defer(label: "D") { later } } }';
    const { completed: first } = await failBeside(query);
    Object.assign(first["D"]?.[0]?.extensions ?? {}, { code: "CHANGED" });
    const { completed: second } = await failBeside(query);
    expect(second["D"]).toEqual([DROPPED]);
  });

  it("gives none to a fragment or a stream that was whole", async () => {
    const { completed } = await failBeside(`{
      list @stream(label: "S")
      one { id ... @defer(label: "F") { must } ... @defer(label: "ok") { nested { id } } }
    }`);
    expect(completed).toStrictEqual({ S: undefined, F: failed, ok: undefined });
  });

  it("lists it in Relay's failures", async () => {
    const { text } = await failBeside(
      '{ one { id ... @defer(label: "F") { must } ... @defer(label: "D") { later } } }',
      "multipart/mixed; incrementalSpec=relay",
    );
    expect(readMultipartJson(text).flat()).toContainEqual(
      expect.objectContaining({
        data: null,
        failures: [
          { label: "F", path: ["one"], errors: failed },
          { label: "D", path: ["one"], errors: [DROPPED] },
        ],
      }),
    );
  });
});

describe("payloadErrors and mapPayloadErrors on GraphQL's incremental format", () => {
  const inIncremental = new GqlError("in incremental");
  const inCompleted = new GqlError("in completed");
  const own = new GqlError("own");
  const payload: GqlResult = Object.assign(
    { errors: [own] },
    {
      incremental: [{ id: "0", data: { a: null }, errors: [inIncremental] }],
      completed: [{ id: "1", errors: [inCompleted] }, { id: "0" }],
      hasNext: true,
    },
  );
  // A payload that only reports a failure.
  const completedOnly: IncrementalPayload = {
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
      (error) => new GqlError(`mapped ${error.message}`),
    );
    expect(renamed).not.toBe(completedOnly);
    expect(structuredClone(renamed)).toMatchObject({
      completed: [{ id: "1", errors: [{ message: "mapped in completed" }] }],
      hasNext: false,
    });
    const onlyCompleted = mapPayloadErrors(payload, (error) =>
      error === inCompleted ? new GqlError("masked") : error,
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

describe("aborts on GraphQL's incremental format", () => {
  it("a client that cancels after the initial payload closes the @stream source, and no later payload reaches the result hooks", async () => {
    const { schema, hold, watched } = fixture();
    const { server, reported, seen } = observeResults(schema);
    const request = post(
      { query: "{ hello watched @stream(initialCount: 1) ... @defer { slow } }" },
      { accept: V02 },
    );
    const response = await server.handle(request);
    expect(response.headers.get("content-type")).toBe(V02_TYPE);
    const { text, reader } = await readInitial(response);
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
    // The engine closed the @stream source as the core signal aborted.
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
