// The queries whose payloads the converter tests are built from, and how they are recorded: each
// one POSTed to the served /graphql (test/support/serve.ts), its multipart body read part by part.
// `RECORD_PAYLOADS=1 pnpm exec vitest run test/convert.test.ts` writes test/fixtures/payloads.json.
import { parseJson } from "../../app/relay/convert.ts";
import type { JsonValue } from "../../app/relay/convert.ts";
import { ACCEPT } from "../../app/relay/fetchGraphQL.ts";
import { readParts } from "../../app/relay/multipart.ts";

export const NAMES = ["deferred", "streamed", "nested", "failing"] as const;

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
};

/** The parts of the response to `query`, parsed. */
export const record = async (origin: string, query: string): Promise<Array<JsonValue>> => {
  const response = await fetch(`${origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT },
    body: JSON.stringify({ query }),
  });
  const parts: Array<JsonValue> = [];
  for await (const text of readParts(response)) {
    parts.push(parseJson(text));
  }
  return parts;
};
