// Relay's own payloads (docs/plan.html R1, `multipart/mixed; incrementalSpec=relay`): the Accept
// header selects them; the operation runs in GraphQL's incremental format, which the core converts after the
// result hooks into the payloads Relay's network layer reads; a @defer or @stream without a label
// is refused before execution; the encoder keeps pulling past a part that becomes no payload; and
// the converter keeps only what a pending fragment can replay. The payloads themselves are checked
// against the docs app's converter in apps/docs/test/relayPayloads.test.ts.
import { describe, expect, it } from "vitest";

import { negotiate } from "../src/core/http.ts";
import { createRelayConverter } from "../src/core/relayPayloads.ts";
import type { PayloadSource, StreamPayload } from "../src/core/stream.ts";
import {
  apq,
  createServer,
  incremental,
  INCREMENTAL_SPEC_RELAY,
  maskErrors,
  reportErrors,
  sha256Hex,
  trustedDocuments,
  withIncrementalDirectives,
} from "../src/index.ts";
import type {
  GqlResult,
  GqlResultError,
  GratosSchema,
  IncrementalPayload,
  JsonObject,
  Plugin,
} from "../src/index.ts";
import { run } from "./support/engine.ts";
import { flush, gate, gql, post, send } from "./support/http.ts";
import { incrementalRequest, recordingLogger, respondFrom } from "./support/incremental.ts";
import { fieldOf, makeSchema } from "./support/schema.ts";
import { readMultipartJson, readSse, readUntil } from "./support/stream.ts";

const RELAY = "multipart/mixed; incrementalSpec=relay";
const V02 = "multipart/mixed; incrementalSpec=v0.2";
const RELAY_TYPE = 'multipart/mixed; boundary="-"; incrementalSpec=relay';
/** The docs app's Accept (apps/docs/app/relay/fetchGraphQL.ts). */
const APP_ACCEPT =
  "multipart/mixed; incrementalSpec=relay, multipart/mixed; incrementalSpec=v0.2; q=0.9, application/graphql-response+json, application/json";

const SDL = `
  type Item { id: ID! slow: String }
  type Query {
    hello: String
    counted: String
    slow: String
    failsNonNull: String!
    nullableFails: String
    items: [Item]
    streamed: [Item]
    trailing: [Item]
    failingStream: [Item]
  }
  type Tick { n: Int }
  type Subscription { tick: Tick }
`;

const fixture = () => {
  const calls = { counted: 0, slow: 0 };
  const schema = makeSchema(SDL, {
    Query: {
      hello: () => "world",
      counted: () => {
        calls.counted += 1;
        return "counted";
      },
      slow: async () => {
        calls.slow += 1;
        await flush();
        return "slow";
      },
      failsNonNull: async () => {
        await Promise.resolve();
        throw new Error("secret non-null failure");
      },
      nullableFails: () => {
        throw new Error("nullable failure");
      },
      items: () => [{ id: "1" }, { id: "2" }],
      async *streamed() {
        yield { id: "1" };
        yield { id: "2" };
        yield { id: "3" };
      },
      // Ends a while after its last item, so its completion is a part of its own.
      async *trailing() {
        yield { id: "1" };
        yield { id: "2" };
        await new Promise((resolve) => {
          setTimeout(resolve, 5);
        });
      },
      async *failingStream() {
        yield { id: "1" };
        await Promise.resolve();
        throw new Error("the stream failed");
      },
    },
  });
  const tick = fieldOf(schema, "Subscription.tick");
  Object.assign(tick, {
    async *subscribe() {
      yield { tick: { n: 1 } };
    },
  });
  return { schema, calls };
};

const sendDeferred = incrementalRequest(fixture);
const sendRelay = async (query: string, plugins?: ReadonlyArray<Plugin>, accept = RELAY) => {
  const { response, calls, text } = await sendDeferred(query, accept, plugins);
  return { response, calls, parts: readMultipartJson(text) };
};

/** A result hook that adds `extensions` to every later payload. */
const tagging = (extensions: JsonObject): Plugin => {
  let seen = 0;
  return {
    onResult: (payload) => {
      seen += 1;
      return seen === 1 ? undefined : { ...payload, extensions };
    },
  };
};

/** A source that yields `parts` (later payloads), then waits forever if `hold`. */
const sourceOf = (
  parts: ReadonlyArray<StreamPayload>,
  hold = false,
): PayloadSource & { readonly returned: () => boolean } => {
  let index = 0;
  let returned = false;
  const waiting = gate<IteratorResult<StreamPayload, void>>();
  return {
    next: () => {
      const part = parts[index];
      index += 1;
      if (part !== undefined) {
        return Promise.resolve({ done: false, value: part });
      }
      return hold ? waiting.promise : Promise.resolve({ done: true, value: undefined });
    },
    return: () => {
      returned = true;
      waiting.resolve({ done: true, value: undefined });
      return Promise.resolve();
    },
    returned: () => returned,
  };
};

/** The initial payload of a stream announced at `list`. */
const initialPart: IncrementalPayload = {
  data: { list: [] },
  pending: [{ id: "0", path: ["list"], label: "S" }],
  hasNext: true,
};

const respond = (rest: PayloadSource): Response =>
  respondFrom(initialPart, rest, "incrementalSpec=relay");

/**
 * The parts of a response whose first payload announces a deferred fragment `D`, and whose source
 * then fails with `failure`, or ends, before its last payload. `hook` is its result hook.
 */
const endedEarly = async (
  failure?: Error,
  hook?: (payload: GqlResult) => GqlResult,
): Promise<ReadonlyArray<unknown>> => {
  const initial: IncrementalPayload = {
    data: { hello: "world" },
    pending: [{ id: "0", path: [], label: "D" }],
    hasNext: true,
  };
  const response = respondFrom(
    initial,
    {
      next: () =>
        failure === undefined
          ? Promise.resolve({ done: true, value: undefined })
          : Promise.reject(failure),
      return: () => Promise.resolve(),
    },
    "incrementalSpec=relay",
    hook === undefined ? {} : { process: hook },
  );
  return readMultipartJson(await response.text());
};

/** A later payload of GraphQL's incremental format. */
const later = (part: Omit<IncrementalPayload, "hasNext">, hasNext = true): StreamPayload => {
  const result: IncrementalPayload = { ...part, hasNext };
  return { result, hasNext };
};

/** Runs `query` and converts every part, recording the most the converter kept. */
const keptWhile = async (
  schema: GratosSchema,
  query: string,
): Promise<{ readonly most: number; readonly last: number; readonly payloads: number }> => {
  const converter = createRelayConverter();
  const result = await run(withIncrementalDirectives(schema), query);
  if (!("initialResult" in result)) {
    throw new Error("not incremental");
  }
  let most = 0;
  let parts = 0;
  let payloads = converter.convert(result.initialResult, true).length;
  const { subsequentResults } = result;
  for (let next = await subsequentResults.next(); next.done !== true;) {
    const part = next.value;
    payloads += converter.convert(part, part.hasNext).length;
    // Measuring walks everything kept: a sample is enough.
    parts += 1;
    if (parts % 250 === 0) {
      most = Math.max(most, converter.retained());
    }
    next = await subsequentResults.next();
  }
  return { most, last: converter.retained(), payloads };
};

/** An `errors` getter that answers once: the payload must be built from that one read. */
const once = (payload: GqlResult): GqlResult => {
  const { errors } = payload;
  if (errors === undefined) {
    return payload;
  }
  let read = false;
  return {
    extensions: { tag: "t" },
    get errors() {
      const first = !read;
      read = true;
      return first ? errors : [];
    },
  };
};

describe("negotiating Relay's payloads", () => {
  it.each<[string, string | null, string | undefined]>([
    ["incrementalSpec=relay", RELAY, "incrementalSpec=relay"],
    ["quoted", 'multipart/mixed;incrementalSpec="relay"', "incrementalSpec=relay"],
    [
      "with the boundary",
      'multipart/mixed; boundary="-"; incrementalSpec=relay',
      "incrementalSpec=relay",
    ],
    ["the docs app's Accept", APP_ACCEPT, "incrementalSpec=relay"],
    ["as multipart/*", "multipart/*;incrementalSpec=relay", "incrementalSpec=relay"],
    // Only a multipart range asks for it.
    ["as */*", "*/*;incrementalSpec=relay", undefined],
    [
      "as */*, beside GraphQL's",
      "*/*;incrementalSpec=relay, " + V02 + ";q=0.5",
      "incrementalSpec=v0.2",
    ],
    ["beside GraphQL's, at the same quality", `${RELAY}, ${V02}`, "incrementalSpec=v0.2"],
    [
      "beside a bare range, at the same quality",
      `${RELAY}, multipart/mixed`,
      "incrementalSpec=v0.2",
    ],
    ["beside GraphQL's at a lower quality", `${RELAY}, ${V02};q=0.9`, "incrementalSpec=relay"],
    ["at a lower quality than GraphQL's", `${RELAY};q=0.5, ${V02}`, "incrementalSpec=v0.2"],
    ["q=0 on it, beside a bare range", `${RELAY};q=0, multipart/mixed`, "incrementalSpec=v0.2"],
    // The exact range is the more specific: its q=0 refuses what the wildcard names.
    [
      "q=0 on it, beside a multipart/* that names it",
      `${RELAY};q=0, multipart/*;incrementalSpec=relay`,
      undefined,
    ],
    // A range that names no format never selects it.
    ["a bare multipart/*", "multipart/*", "incrementalSpec=v0.2"],
    ["a wildcard", "*/*", "incrementalSpec=v0.2"],
    ["a wildcard, the default refused", `${V02};q=0, */*`, undefined],
    [
      "an unknown value, with JSON",
      "multipart/mixed;incrementalSpec=relay2, application/json",
      undefined,
    ],
    [
      "a range with another parameter, with JSON",
      "multipart/mixed;level=1;incrementalSpec=relay, application/json",
      undefined,
    ],
  ])("%s: %s", (_name, accept, format) => {
    expect(negotiate(accept)?.multipart).toBe(format);
  });

  it("exports the value", () => {
    expect(INCREMENTAL_SPEC_RELAY).toBe("relay");
  });

  it("names it in the Content-Type", async () => {
    const { response, parts } = await sendRelay('{ hello ... @defer(label: "D") { slow } }');
    expect(response.headers.get("content-type")).toBe(RELAY_TYPE);
    expect(parts).toEqual([
      [{ data: { hello: "world" } }],
      [{ data: { hello: "world", slow: "slow" }, label: "D", path: [], hasNext: false }],
    ]);
  });

  it("sends a multipart-only client a single result as one part, with hasNext: false", async () => {
    const { response, parts } = await sendRelay("{ hello }");
    expect(response.headers.get("content-type")).toBe(RELAY_TYPE);
    expect(parts).toEqual([[{ data: { hello: "world" }, hasNext: false }]]);
  });
});

describe("the label Relay matches each payload by", () => {
  it.each([
    ["no label", "{ hello ... @defer { counted } }", "@defer"],
    ["label: null", "{ hello ... @defer(label: null) { counted } }", "@defer"],
    ['label: ""', '{ hello ... @defer(label: "") { counted } }', "@defer"],
    ["if: false", "{ hello ... @defer(if: false) { counted } }", "@defer"],
    ["in a fragment", "{ hello ...F } fragment F on Query { ... @defer { counted } }", "@defer"],
    [
      "in a fragment, if: false",
      "{ hello ...F } fragment F on Query { ... @defer(if: false) { counted } }",
      "@defer",
    ],
    ["a @stream, if: false", "{ counted streamed @stream(if: false) { id } }", "@stream"],
    ["a @stream", "{ counted streamed @stream(initialCount: 1) { id } }", "@stream"],
  ])(
    "refuses %s with a 400 before any resolver or onExecute hook, and runs it in GraphQL's format",
    async (_name, query, directive) => {
      const { schema, calls } = fixture();
      const hooks: Array<string> = [];
      const server = createServer({
        schema,
        plugins: [
          {
            onExecute: () => {
              hooks.push("onExecute");
              return undefined;
            },
          },
          incremental(),
        ],
      });
      const refused = await gql(server, query, {
        accept: `${RELAY}, application/graphql-response+json`,
      });
      expect(refused.status).toBe(400);
      expect(refused.body?.errors).toEqual([
        {
          message: `${directive} needs a label with Accept: multipart/mixed; incrementalSpec=relay: Relay matches each deferred or streamed payload by its label.`,
        },
      ]);
      expect(calls.counted).toBe(0);
      expect(hooks).toEqual([]);
      const response = await server.handle(post({ query }, { accept: V02 }));
      expect(response.status).toBe(200);
      await response.text();
      expect(calls.counted).toBe(1);
    },
  );

  it("runs a query whose every @defer and @stream has a label", async () => {
    const { parts } = await sendRelay(
      '{ hello ... @defer(label: "D") { counted } streamed @stream(initialCount: 1, label: "S") { id } }',
    );
    expect(parts.length).toBeGreaterThan(1);
  });

  it("answers a client that accepts only multipart/mixed with the refusal as JSON", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const refused = await gql(server, "{ hello ... @defer { counted } }", { accept: RELAY });
    expect(refused.status).toBe(400);
    expect(refused.headers.get("content-type")).toBe(
      "application/graphql-response+json; charset=utf-8",
    );
  });

  it("keeps each selected operation's answer, whatever the Accept of each request", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const query =
      'query Labelled { hello ... @defer(label: "D") { counted } } query Bare { hello ... @defer { counted } }';
    for (let round = 0; round < 2; round += 1) {
      for (const [operationName, accept, status] of [
        ["Labelled", RELAY, 200],
        ["Bare", RELAY, 400],
        ["Bare", V02, 200],
        ["Labelled", V02, 200],
      ] as const) {
        const response = await server.handle(post({ query, operationName }, { accept }));
        expect(response.status, `${operationName} under ${accept}`).toBe(status);
        await response.text();
      }
    }
  });

  it("refuses a document apq() or trustedDocuments() resolves", async () => {
    const { schema } = fixture();
    const query = "{ hello ... @defer { counted } }";
    const hash = await sha256Hex(query);
    const persisted = { persistedQuery: { version: 1, sha256Hash: hash } };
    const refused = {
      message:
        "@defer needs a label with Accept: multipart/mixed; incrementalSpec=relay: Relay matches each deferred or streamed payload by its label.",
    };
    const withApq = createServer({ schema, plugins: [apq(), incremental()] });
    const sent = await send(withApq, post({ query, extensions: persisted }, { accept: RELAY }));
    expect(sent.status).toBe(400);
    expect(sent.error).toMatchObject(refused);
    // Stored under GraphQL's incremental format, then asked for by its hash alone: the cache hit is
    // refused too.
    const stored = await withApq.handle(post({ query, extensions: persisted }, { accept: V02 }));
    expect(stored.status).toBe(200);
    await stored.text();
    const hit = await send(withApq, post({ extensions: persisted }, { accept: RELAY }));
    expect(hit.status).toBe(400);
    expect(hit.error).toMatchObject(refused);
    const trusted = createServer({
      schema,
      plugins: [trustedDocuments({ documents: { bare: query } }), incremental()],
    });
    const fromTrusted = await send(trusted, post({ documentId: "bare" }, { accept: RELAY }));
    expect(fromTrusted.status).toBe(400);
    expect(fromTrusted.error).toMatchObject(refused);
    const v02 = await trusted.handle(post({ documentId: "bare" }, { accept: V02 }));
    expect(v02.status).toBe(200);
    await v02.text();
  });

  it("does not check a subscription, which never runs incrementally", async () => {
    const { schema } = fixture();
    const server = createServer({ schema, plugins: [incremental()] });
    const response = await server.handle(
      post(
        { query: "subscription { tick { n ... @defer(if: false) { n } } }" },
        { accept: `text/event-stream, ${RELAY}` },
      ),
    );
    expect(response.status).toBe(200);
    expect(readSse(await response.text()).payloads).toEqual([{ data: { tick: { n: 1 } } }]);
  });
});

describe("Relay's payloads on the wire", () => {
  it("sends each streamed item as a payload at its index, and the end on the last payload", async () => {
    const { parts } = await sendRelay('{ streamed @stream(initialCount: 1, label: "S") { id } }');
    const flat = parts.flat();
    expect(flat[0]).toEqual({ data: { streamed: [{ id: "1" }] } });
    expect(
      flat.filter(
        (payload) => typeof payload === "object" && payload !== null && "label" in payload,
      ),
    ).toMatchObject([
      { data: { id: "2" }, label: "S", path: ["streamed", 1] },
      { data: { id: "3" }, label: "S", path: ["streamed", 2] },
    ]);
    // Only the last payload says the response ended.
    expect(flat.at(-1)).toMatchObject({ hasNext: false });
    expect(flat.slice(0, -1).some((payload) => JSON.stringify(payload).includes("hasNext"))).toBe(
      false,
    );
  });

  it("replays a field's error with the fragment that resends its null", async () => {
    const { parts } = await sendRelay(
      '{ nullableFails ... @defer(label: "D") { nullableFails hello } }',
    );
    expect(parts).toEqual([
      [
        {
          data: { nullableFails: null },
          errors: [
            expect.objectContaining({ message: "nullable failure", path: ["nullableFails"] }),
          ],
        },
      ],
      [
        {
          data: { nullableFails: null, hello: "world" },
          errors: [
            expect.objectContaining({ message: "nullable failure", path: ["nullableFails"] }),
          ],
          label: "D",
          path: [],
          hasNext: false,
        },
      ],
    ]);
  });

  it("masks a failed fragment's error before converting it, reports it once, and lists it in failures", async () => {
    const reported: Array<GqlResultError> = [];
    const { parts } = await sendRelay(
      '{ hello ... @defer(label: "F") { failsNonNull } ... @defer(label: "ok") { counted } }',
      [
        incremental(),
        reportErrors((error) => {
          reported.push(error);
        }),
        maskErrors(),
      ],
    );
    const text = JSON.stringify(parts);
    expect(text).not.toContain("secret");
    const flat = parts.flat();
    expect(flat).toContainEqual(
      expect.objectContaining({
        data: expect.objectContaining({ hello: "world", failsNonNull: null }),
        errors: [expect.objectContaining({ message: "Unexpected error.", path: ["failsNonNull"] })],
        label: "F",
        path: [],
      }),
    );
    expect(flat).toContainEqual(
      expect.objectContaining({
        data: null,
        extensions: {},
        failures: [
          {
            label: "F",
            path: [],
            errors: [
              expect.objectContaining({ message: "Unexpected error.", path: ["failsNonNull"] }),
            ],
          },
        ],
      }),
    );
    expect(reported.map((error) => error.message)).toEqual(["secret non-null failure"]);
  });

  it("reports a failed stream in failures only: its list keeps the items that arrived", async () => {
    const { parts } = await sendRelay(
      '{ failingStream @stream(initialCount: 0, label: "S") { id } }',
    );
    const flat = parts.flat();
    expect(flat).toContainEqual({ data: { id: "1" }, label: "S", path: ["failingStream", 0] });
    const failures = flat.find(
      (payload) => typeof payload === "object" && payload !== null && "failures" in payload,
    );
    expect(failures).toMatchObject({
      data: null,
      failures: [
        { label: "S", path: ["failingStream"], errors: [{ message: "the stream failed" }] },
      ],
    });
    // No payload for the stream itself: its errors have no field to sit on.
    expect(
      flat.filter(
        (payload) =>
          typeof payload === "object" &&
          payload !== null &&
          "path" in payload &&
          "errors" in payload,
      ),
    ).toEqual([]);
  });

  it("keeps a stream's items at their indexes when the stream's field is aliased constructor", async () => {
    // Announced inside a deferred fragment: its list arrives with the fragment, in an object the
    // converter made, whose inherited `constructor` must not read as the list.
    const { parts } = await sendRelay(
      '{ ... @defer(label: "D") { constructor: streamed @stream(initialCount: 1, label: "S") { id } } }',
    );
    const flat = parts.flat();
    expect(flat).toContainEqual(
      expect.objectContaining({ data: { constructor: [{ id: "1" }] }, label: "D", path: [] }),
    );
    expect(
      flat
        .filter((payload) => typeof payload === "object" && payload !== null && "label" in payload)
        .flatMap((payload) =>
          typeof payload === "object" && payload !== null && "path" in payload
            ? [payload.path]
            : [],
        ),
    ).toEqual([[], ["constructor", 1], ["constructor", 2]]);
  });

  it("ends a response whose source failed on its errors payload, with hasNext: false", async () => {
    const parts = await endedEarly(new Error("the source failed"));
    expect(parts).toEqual([
      [{ data: { hello: "world" } }],
      [{ errors: [expect.objectContaining({ message: expect.any(String) })], hasNext: false }],
    ]);
  });

  it("ends a response that stopped before its last payload on the server's errors payload", async () => {
    const parts = await endedEarly();
    expect(parts.at(-1)).toEqual([
      {
        errors: [{ message: "The incremental result ended before its last payload." }],
        hasNext: false,
      },
    ]);
  });

  it("puts a hook's extensions on the part's first payload, else on a skipped one of their own", async () => {
    const { parts } = await sendRelay('{ trailing @stream(initialCount: 0, label: "S") { id } }', [
      incremental(),
      tagging({ tag: "t" }),
    ]);
    const later = parts.slice(1);
    for (const part of later) {
      expect(Array.isArray(part)).toBe(true);
      expect(Array.isArray(part) ? part[0] : undefined).toMatchObject({ extensions: { tag: "t" } });
    }
    // The stream's completion becomes no payload: its extensions are a skipped payload's.
    expect(later.at(-1)).toEqual([{ data: null, extensions: { tag: "t" }, hasNext: false }]);
  });

  it("puts a hook's extensions on the server's own errors payload when the part has no data", async () => {
    const parts = await endedEarly(new Error("the source failed"), (payload) =>
      "pending" in payload ? payload : { ...payload, extensions: { tag: "t" } },
    );
    expect(parts.at(-1)).toEqual([
      {
        errors: [expect.objectContaining({ message: expect.any(String) })],
        extensions: { tag: "t" },
        hasNext: false,
      },
    ]);
  });

  it("reads a result hook's payload as JSON does: a getter's value included", async () => {
    const getters: Plugin = {
      onResult: (payload) => {
        const { data } = payload;
        return data === undefined
          ? undefined
          : {
              get data() {
                return data;
              },
            };
      },
    };
    const { parts } = await sendRelay("{ hello }", [incremental(), getters]);
    expect(parts).toEqual([[{ data: { hello: "world" }, hasNext: false }]]);
  });

  it("reads a hook's errors getter once, on the server's own last payload", async () => {
    const parts = await endedEarly(new Error("the source failed"), once);
    expect(parts.at(-1)).toEqual([
      {
        errors: [expect.objectContaining({ message: expect.any(String) })],
        extensions: { tag: "t" },
        hasNext: false,
      },
    ]);
  });

  it("puts a part's extensions-only payload before its failures", async () => {
    const { parts } = await sendRelay(
      '{ failingStream @stream(initialCount: 0, label: "S") { id } }',
      [incremental(), tagging({ tag: "t" })],
    );
    const last = parts.at(-1);
    expect(last).toMatchObject([
      { data: null, extensions: { tag: "t" } },
      { data: null, extensions: {}, failures: [{ label: "S" }], hasNext: false },
    ]);
  });

  it("never reads a hook's own extensions.failures as failures", async () => {
    const { parts } = await sendRelay('{ trailing @stream(initialCount: 0, label: "S") { id } }', [
      incremental(),
      tagging({ failures: ["the hook's"] }),
    ]);
    const flat = parts.flat();
    expect(
      flat.some(
        (payload) => typeof payload === "object" && payload !== null && "failures" in payload,
      ),
    ).toBe(false);
    expect(flat.at(-1)).toEqual({
      data: null,
      extensions: { failures: ["the hook's"] },
      hasNext: false,
    });
  });

  it("fails the stream with a message of its own when a payload cannot be converted", async () => {
    const { schema } = fixture();
    const logger = recordingLogger();
    let seen = 0;
    const renaming: Plugin = {
      onResult: (payload) => {
        seen += 1;
        if (seen === 1) {
          return undefined;
        }
        // An entry under an id that was never announced.
        return { ...payload, incremental: [{ id: "unknown", data: {} }] } as GqlResult;
      },
    };
    const server = createServer({ schema, plugins: [incremental(), renaming], logger });
    const response = await server.handle(
      post({ query: '{ hello ... @defer(label: "D") { slow } }' }, { accept: RELAY }),
    );
    await expect(response.text()).rejects.toThrow();
    expect(logger.errors).toContain(
      "gratos-server: a streamed payload could not be converted to Relay's payloads.",
    );
  });
});

describe("the encoder, on parts that become no payload", () => {
  it("pulls past consecutive parts that become nothing, to the next that sends a payload", async () => {
    const response = respond(
      sourceOf([
        later({ pending: [] }),
        later({ pending: [] }),
        later({ incremental: [{ id: "0", items: [{ id: "a" }] }] }),
        later({ completed: [{ id: "0" }] }, false),
      ]),
    );
    expect(readMultipartJson(await response.text())).toEqual([
      [{ data: { list: [] } }],
      [{ data: { id: "a" }, label: "S", path: ["list", 0] }],
      [{ data: null, extensions: {}, hasNext: false }],
    ]);
  });

  it("ends on a last part that becomes nothing, with the skipped end payload", async () => {
    const response = respond(sourceOf([later({ completed: [{ id: "0" }] }, false)]));
    const text = await response.text();
    expect(text.endsWith("---\r\n")).toBe(true);
    expect(readMultipartJson(text).at(-1)).toEqual([
      { data: null, extensions: {}, hasNext: false },
    ]);
  });

  it("closes the source when the client cancels while the encoder waits for a part that sends", async () => {
    const source = sourceOf([later({ pending: [] }), later({ pending: [] })], true);
    const response = respond(source);
    if (response.body === null) {
      throw new Error("no body");
    }
    const { reader } = await readUntil(response.body, (text) => text.includes('"list"'));
    // This read waits: the two parts become nothing, and the third never comes.
    const pending = reader.read();
    await flush();
    await reader.cancel();
    await pending.catch(() => undefined);
    expect(source.returned()).toBe(true);
  });
});

describe("the converter, on objects it made", () => {
  it("reads own members only: a stream aliased constructor, announced once its fragment holds data", () => {
    // The fragment's data is first merged in an object the converter makes (which inherits
    // Object.prototype); the stream announced after it must find no list there yet, and not the
    // inherited constructor, or its first item would be taken for index 0.
    const converter = createRelayConverter();
    // Copied at once: the converter may change what it gave out on a later part.
    const convert = (part: GqlResult) => structuredClone(converter.convert(part, true));
    const initial: IncrementalPayload = {
      data: {},
      pending: [{ id: "0", path: [], label: "D" }],
      hasNext: true,
    };
    convert(initial);
    const first: IncrementalPayload = {
      incremental: [{ id: "0", data: { title: "t" } }],
      hasNext: true,
    };
    expect(convert(first)).toEqual([]);
    const second: IncrementalPayload = {
      pending: [{ id: "1", path: ["constructor"], label: "S" }],
      incremental: [{ id: "0", data: { constructor: [{ id: "a" }] } }],
      completed: [{ id: "0" }],
      hasNext: true,
    };
    expect(convert(second)).toEqual([
      { data: { title: "t", constructor: [{ id: "a" }] }, label: "D", path: [] },
    ]);
    const third: IncrementalPayload = {
      incremental: [{ id: "1", items: [{ id: "b" }] }],
      completed: [{ id: "1" }],
      hasNext: false,
    };
    expect(structuredClone(converter.convert(third, false))).toEqual([
      { data: { id: "b" }, label: "S", path: ["constructor", 1], hasNext: false },
    ]);
  });
});

describe("the converter, on deferred entries", () => {
  it("puts a deferred entry's extensions on its fragment's payload", () => {
    const converter = createRelayConverter();
    const initial: IncrementalPayload = {
      data: {},
      pending: [{ id: "0", path: [], label: "D" }],
      hasNext: true,
    };
    converter.convert(initial, true);
    const done: IncrementalPayload = {
      incremental: [
        { id: "0", data: { a: 1 }, extensions: { trace: "x", step: 1 } },
        { id: "0", data: { b: 2 }, extensions: { step: 2 } },
      ],
      completed: [{ id: "0" }],
      hasNext: false,
    };
    expect(structuredClone(converter.convert(done, false))).toEqual([
      {
        data: { a: 1, b: 2 },
        extensions: { trace: "x", step: 2 },
        label: "D",
        path: [],
        hasNext: false,
      },
    ]);
  });

  it("fails a fragment over many earlier field errors, replaying them all and nulling only its own", () => {
    const converter = createRelayConverter();
    const count = 20_000;
    const initial: IncrementalPayload = {
      data: { items: Array.from({ length: count }, () => ({ bad: null })) },
      errors: Array.from({ length: count }, (_, index) => ({
        message: "bad",
        path: ["items", index, "bad"],
      })),
      pending: [{ id: "0", path: [], label: "D" }],
      hasNext: true,
    };
    converter.convert(initial, true);
    const failed: IncrementalPayload = {
      completed: [{ id: "0", errors: [{ message: "failed", path: ["failsNonNull"] }] }],
      hasNext: false,
    };
    // The earlier errors' fields are null already: only the completion's own error nulls one
    // (60,000 earlier errors took 1.4 s when each nulled its field again, 21 ms now).
    const [payload] = converter.convert(failed, false);
    expect(payload?.errors).toHaveLength(count + 1);
    expect(payload?.data).toMatchObject({ failsNonNull: null });
  });
});

describe("the converter, on many errors", () => {
  it("replays 150,000 field errors under one fragment", () => {
    const converter = createRelayConverter();
    const count = 150_000;
    const initial: IncrementalPayload = {
      data: { list: Array.from({ length: count }, () => null) },
      errors: Array.from({ length: count }, (_, index) => ({
        message: "failed",
        path: ["list", index],
      })),
      pending: [{ id: "0", path: [], label: "D" }],
      hasNext: true,
    };
    converter.convert(initial, true);
    const done: IncrementalPayload = {
      incremental: [{ id: "0", data: { title: "t" } }],
      completed: [{ id: "0" }],
      hasNext: false,
    };
    const [payload] = converter.convert(done, false);
    expect(payload?.errors).toHaveLength(count);
    // A guard against a call that spreads too many arguments, not a timing: CI runners are slow.
  }, 30_000);
});

describe("what the converter keeps", () => {
  const ITEMS = 10_000;

  /** A schema with a long stream, and a slow field `release` lets resolve. */
  const longStream = () => {
    const release = gate();
    const schema = makeSchema(
      `type Item { id: ID! slow: String } type Query { slow: String items: [Item] }`,
      {
        Query: {
          slow: async () => {
            await release.promise;
            return "slow";
          },
          async *items() {
            for (let index = 0; index < ITEMS; index += 1) {
              yield { id: String(index) };
              await Promise.resolve();
            }
            release.resolve();
          },
        },
        Item: {
          slow: async () => {
            await release.promise;
            return "slow";
          },
        },
      },
    );
    return schema;
  };

  it("keeps nothing of a stream no pending fragment encloses", async () => {
    const { most, last, payloads } = await keptWhile(
      longStream(),
      '{ items @stream(initialCount: 0, label: "S") { id } }',
    );
    expect(payloads).toBeGreaterThanOrEqual(ITEMS);
    expect(most).toBeLessThan(10);
    expect(last).toBe(0);
  });

  it("keeps the items under a slow enclosing @defer until it completes, then drops them", () => {
    // Fed by hand: the engine sends no item while a @defer above the list is pending.
    const converter = createRelayConverter();
    const initial: IncrementalPayload = {
      data: { items: [] },
      pending: [
        { id: "D", path: [], label: "D" },
        { id: "S", path: ["items"], label: "S" },
      ],
    };
    converter.convert(initial, true);
    for (let index = 0; index < ITEMS; index += 1) {
      const item: IncrementalPayload = {
        incremental: [{ id: "S", items: [{ id: String(index) }] }],
      };
      converter.convert(item, true);
    }
    expect(converter.retained()).toBeGreaterThan(ITEMS);
    const slow: IncrementalPayload = {
      incremental: [{ id: "D", data: { slow: "slow" } }],
      completed: [{ id: "D" }],
    };
    converter.convert(slow, true);
    expect(converter.retained()).toBe(0);
  });

  it("keeps each item that holds a pending @defer until it completes, and no longer", async () => {
    // Each item's deferred field resolves soon after the item: what is kept falls as they complete.
    // A turn of the event loop per item is slow, so fewer items than the other tests.
    const STAGGERED = 2000;
    const schema = makeSchema(`type Item { id: ID! soon: String } type Query { items: [Item] }`, {
      Query: {
        async *items() {
          for (let index = 0; index < STAGGERED; index += 1) {
            yield { id: String(index) };
            // A turn of the event loop per item: the deferred fields before it resolve first.
            await flush();
          }
        },
      },
      Item: {
        soon: async () => {
          await Promise.resolve();
          return "soon";
        },
      },
    });
    const { most, last, payloads } = await keptWhile(
      schema,
      '{ items @stream(initialCount: 0, label: "S") { id ... @defer(label: "D") { soon } } }',
    );
    expect(payloads).toBeGreaterThanOrEqual(2 * STAGGERED);
    expect(most).toBeLessThan(STAGGERED / 10);
    expect(last).toBe(0);
  });

  it("keeps each item that holds a slow @defer, and drops them all once they complete", () => {
    // Fed by hand: the engine has at most 64 deferred fragments in flight.
    const converter = createRelayConverter();
    const initial: IncrementalPayload = {
      data: { items: [] },
      pending: [{ id: "S", path: ["items"], label: "S" }],
    };
    converter.convert(initial, true);
    const fragments = Array.from({ length: ITEMS }, (_, index) => `D${String(index)}`);
    for (const [index, id] of fragments.entries()) {
      const item: IncrementalPayload = {
        pending: [{ id, path: ["items", index], label: "D" }],
        incremental: [{ id: "S", items: [{ id: String(index) }] }],
      };
      converter.convert(item, true);
    }
    expect(converter.retained()).toBeGreaterThan(ITEMS);
    const done: IncrementalPayload = {
      incremental: fragments.map((id) => ({ id, data: { slow: "slow" } })),
      completed: [...fragments, "S"].map((id) => ({ id })),
    };
    expect(converter.convert(done, false)).toHaveLength(ITEMS);
    expect(converter.retained()).toBe(0);
  });
});
