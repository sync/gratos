// The queries whose payloads the converter tests are built from, and how they are recorded: each
// one POSTed to the served /graphql (test/support/serve.ts) by its id, its multipart body read
// part by part. The server runs trusted documents only, so the test serves these as documents of
// its own (RECORDED, beside the app's persisted ones).
// The FAILING ones go to a server of failingSchema() (test/support/failing.ts) instead.
// `RECORD_PAYLOADS=1 pnpm exec vitest run test/convert.test.ts` writes test/fixtures/payloads.json
// (then `pnpm fmt`).
import { parseJson } from "../../app/relay/convert.ts";
import type { JsonValue } from "../../app/relay/convert.ts";
import { ACCEPT } from "../../app/relay/fetchGraphQL.ts";
import { readParts } from "../../app/relay/multipart.ts";

export const NAMES = [
  "deferred",
  "streamed",
  "nested",
  "failing",
  "deferredError",
  "streamedError",
] as const;

export type QueryName = (typeof NAMES)[number];

export const QUERIES: Record<QueryName, string> = {
  deferred: `query Deferred {
    page(slug: "relay") {
      title
      ... @defer(label: "time") { readingTime }
    }
  }`,
  streamed: `query Streamed {
    page(slug: "relay") {
      sections @stream(initialCount: 0, label: "sections") { heading text }
    }
  }`,
  nested: `query Nested {
    page(slug: "getting-started") {
      sections @stream(initialCount: 1, label: "sections") {
        heading
        ... @defer(label: "detail") { detail }
      }
    }
  }`,
  failing: `query Failing {
    page(slug: "relay") { title }
    ... @defer(label: "missing") { node(id: "bm8tc3VjaDppZA") { id } }
  }`,
  deferredError: `query DeferredError {
    page(slug: "relay") {
      title
      ... @defer(label: "time") { readingTime }
    }
  }`,
  streamedError: `query StreamedError {
    page(slug: "relay") {
      sections @stream(initialCount: 0, label: "sections") { heading text }
    }
  }`,
};

/** The queries recorded against failingSchema() (test/support/failing.ts), not the docs schema. */
export const FAILING: ReadonlySet<QueryName> = new Set(["deferredError", "streamedError"]);

/** The recorded queries as trusted documents, under the id `recorded:<name>`. */
export const RECORDED: Readonly<Record<string, string>> = Object.fromEntries(
  NAMES.map((name) => [`recorded:${name}`, QUERIES[name]]),
);

/** The parts of the response to the query `name`, sent by its id, parsed. */
export const record = async (origin: string, name: QueryName): Promise<Array<JsonValue>> => {
  const response = await fetch(`${origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT },
    body: JSON.stringify({ documentId: `recorded:${name}` }),
  });
  const parts: Array<JsonValue> = [];
  for await (const text of readParts(response)) {
    parts.push(parseJson(text));
  }
  return parts;
};
