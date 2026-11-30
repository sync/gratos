// The search benchmark's reading of a subscription (bench/search.ts, firstStage): a sample is
// recorded only once the first `next` event holds the TITLES stage. The server answers an unknown
// persisted id with a 200, an error payload in `next`, then `complete`; the bench fails on it
// instead of counting it as a search. A typist's round ends only once every subscription it
// started has ended, so no reader outlives its round.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getRequest } from "relay-runtime";

import { firstStage, type } from "../bench/search.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { serve, until } from "./support/serve.ts";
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

  it("ends a typist's round only once its last subscription has ended, not at its first stage", async () => {
    // The gate holds every search's second stage: the last search has its TITLES, and no end.
    served.gate.hold();
    try {
      let ended = false;
      const typing = type(served.origin, 0, ["re"]).then((samples) => {
        ended = true;
        return samples;
      });
      await until(() => (served.gate.held() > 0 ? true : undefined));
      // Past the typist's last keystroke and its pause (at most 100 + 2 × 140 ms).
      await new Promise((resolve) => {
        setTimeout(resolve, 800);
      });
      expect(ended).toBe(false);
      expect(served.gate.held()).toBe(1);
      served.gate.release();
      const samples = await typing;
      expect(samples).toHaveLength(2);
      // The last search's latency is still its first stage's.
      expect(samples.at(-1)?.ms).toBeGreaterThan(0);
    } finally {
      served.gate.release();
    }
  });
});
