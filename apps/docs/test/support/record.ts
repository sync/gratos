// The responses the converter tests are built from, and how they are recorded, in the standard
// incremental format (incrementalSpec=v0.2: test/fixtures/payloads-v0.2.json, read by
// app/relay/convertV02.ts). Each query is POSTed to a served /graphql (test/support/serve.ts) by its
// id, and its multipart body read part by part.
// - The RECORDED queries are the test's own: the server runs trusted documents only, so the test
//   serves them as documents of its own (`recorded:<name>`, beside the app's persisted ones).
// - The PAGE ones are fixtureQuery (test/relay/fixture.ts, D0's page query), by the id
//   test/support/fixtures.ts gives it, on a schema made to fail (test/support/failing.ts), so a
//   real Relay environment can read them.
// - failedSibling is siblingsQuery (test/relay/siblings.ts, compiled but never persisted), by its
//   text as a recorded query, on a schema made to fail, for a real Relay environment too; so is
//   failedAbstract, abstractQuery (test/relay/abstract.ts), and nullItem, nullItemQuery
//   (test/relay/nullItem.ts).
// Each name is served by the schema SCHEMAS gives it (the fixture schema by default:
// test/support/fixtures.ts).
// - test/fixtures/payloads-v0.2-siblings.json has the failed ones as graphql-js's delivery gives them
//   (recorded from gratos-server 0.12): the fragments beside a failed one still arrive, where the
//   server now ends them with it. The converter reads both, so its tests keep them. It is never
//   recorded again.
// `RECORD_PAYLOADS=1 pnpm exec vitest run test/convertV02.test.ts` writes the file (then
// `pnpm fmt`).
import { readFileSync, writeFileSync } from "node:fs";

import type { GratosSchema } from "gratos-server";
import { getRequest } from "relay-runtime";

import { isJsonObject, parseJson } from "../../app/relay/convert.ts";
import type { JsonValue } from "../../app/relay/convert.ts";
import { ACCEPT, ACCEPT_V02, requestBody } from "../../app/relay/fetchGraphQL.ts";
import { readParts } from "../../app/relay/multipart.ts";
import fixtureQuery from "../../src/generated/relay-test/fixtureQuery.graphql.ts";
import abstractQuery from "../../src/generated/relay-test/abstractQuery.graphql.ts";
import nullItemQuery from "../../src/generated/relay-test/nullItemQuery.graphql.ts";
import siblingsQuery from "../../src/generated/relay-test/siblingsQuery.graphql.ts";
import {
  abstractFailureSchema,
  failedDetailSchema,
  failedFragmentSchema,
  failingSchema,
  lateFailureSchema,
  nullItemSchema,
} from "./failing.ts";
import { fixtureDocuments, fixtureSchema, persisted } from "./fixtures.ts";
import { serve } from "./serve.ts";

export const NAMES = [
  "deferred",
  "streamed",
  "nested",
  "failing",
  "deferredError",
  "streamedError",
  "failedFragment",
  "failedDetail",
  "failedSibling",
  "failedAbstract",
  "nullItem",
] as const;

export type QueryName = (typeof NAMES)[number];

/** The test's own queries, served as trusted documents (`recorded:<name>`). */
const QUERIES: Partial<Record<QueryName, string>> = {
  deferred: `query Deferred {
    fixturePage(slug: "relay") {
      title
      ... @defer(label: "time") { readingTime }
    }
  }`,
  streamed: `query Streamed {
    fixturePage(slug: "relay") {
      sections @stream(initialCount: 0, label: "sections") { heading text }
    }
  }`,
  nested: `query Nested {
    fixturePage(slug: "getting-started") {
      sections @stream(initialCount: 1, label: "sections") {
        heading
        ... @defer(label: "detail") { detail }
      }
    }
  }`,
  failing: `query Failing {
    fixturePage(slug: "relay") { title }
    ... @defer(label: "missing") { node(id: "bm8tc3VjaDppZA") { id } }
  }`,
  deferredError: `query DeferredError {
    fixturePage(slug: "relay") {
      title
      ... @defer(label: "time") { readingTime }
    }
  }`,
  streamedError: `query StreamedError {
    fixturePage(slug: "relay") {
      sections @stream(initialCount: 0, label: "sections") { heading text }
    }
  }`,
  failedSibling: getRequest(siblingsQuery).params.text ?? "",
  failedAbstract: getRequest(abstractQuery).params.text ?? "",
  nullItem: getRequest(nullItemQuery).params.text ?? "",
};

/** The schema each name is recorded against, when it is not the fixture schema. */
export const SCHEMAS: Partial<Record<QueryName, () => GratosSchema>> = {
  deferredError: failingSchema,
  streamedError: failingSchema,
  failedFragment: failedFragmentSchema,
  failedDetail: failedDetailSchema,
  failedSibling: lateFailureSchema,
  failedAbstract: abstractFailureSchema,
  nullItem: nullItemSchema,
};

/** The recorded queries as trusted documents, under the id `recorded:<name>`. */
export const RECORDED: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(QUERIES).map(([name, query]) => [`recorded:${name}`, query]),
);

/** The body that asks for `name`: a recorded query's id, else fixtureQuery's, for the Relay page. */
const bodyOf = (name: QueryName): string => {
  if (QUERIES[name] !== undefined) {
    return JSON.stringify({ documentId: `recorded:${name}` });
  }
  return requestBody(getRequest(persisted(fixtureQuery)).params, { slug: "relay" });
};

const FILE = new URL("../fixtures/payloads-v0.2.json", import.meta.url);
const SIBLINGS_FILE = new URL("../fixtures/payloads-v0.2-siblings.json", import.meta.url);

export type Fixtures = Record<QueryName, Array<JsonValue>>;

/** The recorded parts of every name. */
/** Reads the parts of a recorded query from a file of them. */
const partsReader = (file: URL) => {
  const parsed = parseJson(readFileSync(file, "utf8"));
  if (!isJsonObject(parsed)) {
    throw new Error(`${file.pathname} is not an object`);
  }
  return (name: QueryName): Array<JsonValue> => {
    const parts = parsed[name];
    if (!Array.isArray(parts)) {
      throw new Error(`${file.pathname} has no ${name}`);
    }
    return parts.map((part: JsonValue) => part);
  };
};

/** The failed queries' parts in a delivery that still sends what is beside a failed fragment. */
export const readSiblings = () => {
  const partsOf = partsReader(SIBLINGS_FILE);
  return {
    failedFragment: partsOf("failedFragment"),
    failedDetail: partsOf("failedDetail"),
    failedSibling: partsOf("failedSibling"),
    failedAbstract: partsOf("failedAbstract"),
  };
};

export const readFixtures = (): Fixtures => {
  const partsOf = partsReader(FILE);
  return {
    deferred: partsOf("deferred"),
    streamed: partsOf("streamed"),
    nested: partsOf("nested"),
    failing: partsOf("failing"),
    deferredError: partsOf("deferredError"),
    streamedError: partsOf("streamedError"),
    failedFragment: partsOf("failedFragment"),
    failedDetail: partsOf("failedDetail"),
    failedSibling: partsOf("failedSibling"),
    failedAbstract: partsOf("failedAbstract"),
    nullItem: partsOf("nullItem"),
  };
};

/** The parts of the response to `name`, sent by its id, parsed. */
export const record = async (origin: string, name: QueryName): Promise<Array<JsonValue>> => {
  const response = await fetch(`${origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT_V02 },
    body: bodyOf(name),
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("incrementalSpec=v0.2")) {
    throw new Error(`${name} came as ${contentType}, not incrementalSpec=v0.2`);
  }
  const parts: Array<JsonValue> = [];
  for await (const text of readParts(response)) {
    parts.push(parseJson(text));
  }
  return parts;
};

/**
 * The parts of the response to `name` as Relay's own payloads (incrementalSpec=relay, the app's
 * Accept), each an array of payloads: never recorded to a file, since the tests compare them with
 * what the converter makes of the standard format's parts.
 */
export const recordRelay = async (origin: string, name: QueryName): Promise<Array<JsonValue>> => {
  const response = await fetch(`${origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT },
    body: bodyOf(name),
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("incrementalSpec=relay")) {
    throw new Error(`${name} came as ${contentType}, not incrementalSpec=relay`);
  }
  const parts: Array<JsonValue> = [];
  for await (const text of readParts(response)) {
    parts.push(parseJson(text));
  }
  return parts;
};

/** One served /graphql per schema the names need, each with the app's and the test's documents. */
export interface Recorders {
  /** The origin `name` is recorded from. */
  readonly originOf: (name: QueryName) => string;
  readonly close: () => Promise<void>;
}

export const startRecorders = async (): Promise<Recorders> => {
  const documents = { ...fixtureDocuments(fixtureQuery), ...RECORDED };
  const docs = await serve({ schema: fixtureSchema(), documents });
  const served = new Map<() => GratosSchema, Awaited<ReturnType<typeof serve>>>();
  for (const schema of new Set(Object.values(SCHEMAS))) {
    served.set(schema, await serve({ schema: schema(), documents }));
  }
  return {
    originOf: (name) => {
      const schema = SCHEMAS[name];
      return (schema === undefined ? docs : (served.get(schema) ?? docs)).origin;
    },
    close: async () => {
      await docs.close();
      for (const server of served.values()) {
        await server.close();
      }
    },
  };
};

/** Records every name and writes the fixtures file. */
export const recordAll = async (recorders: Recorders): Promise<void> => {
  const fixtures: Record<string, Array<JsonValue>> = {};
  for (const name of NAMES) {
    fixtures[name] = await record(recorders.originOf(name), name);
  }
  writeFileSync(FILE, `${JSON.stringify(fixtures, null, 2)}\n`);
};
