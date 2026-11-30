// The search benchmark's reading of a subscription (bench/search.ts, firstStage): a sample is
// recorded only once the first `next` event holds the TITLES stage. The server answers an unknown
// persisted id with a 200, an error payload in `next`, then `complete`; the bench fails on it
// instead of counting it as a search.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getRequest } from "relay-runtime";

import { firstStage } from "../bench/search.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const { params } = getRequest(searchPaletteSubscription);

let served: Served;

beforeAll(async () => {
  served = await serve();
});

afterAll(async () => {
  await served.close();
});

/** The whole SSE body of a subscription sent with `documentId`. */
const streamOf = async (documentId: string | null | undefined): Promise<string> => {
  const response = await fetch(`${served.origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ documentId, operationName: params.name, variables: { query: "relay" } }),
  });
  expect(response.status).toBe(200);
  return response.text();
};

describe("the search benchmark", () => {
  it("records a sample once the first next event is the TITLES stage", async () => {
    const text = await streamOf(params.id);
    expect(firstStage(text)).toBe("TITLES");
    // Nothing yet: no whole frame.
    expect(firstStage("")).toBeUndefined();
    expect(firstStage(text.slice(0, text.indexOf("\n\n")))).toBeUndefined();
  });

  it("fails on an error payload: an unknown persisted id is not a search", async () => {
    const text = await streamOf("sha256:0000");
    expect(text).toContain("event: next");
    expect(() => firstStage(text)).toThrow(/not the TITLES stage/);
  });
});
