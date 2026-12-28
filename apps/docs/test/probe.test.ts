// The probe (src/services/Probe.ts) records how the search subscription's resolver ended, for the
// browser tests. The host records only with DOCS_PROBE=1: otherwise every search would append to a
// list that lives as long as the process.
import { getRequest } from "relay-runtime";
import { afterEach, describe, expect, it } from "vitest";

import { isJsonList, isJsonObject, parseJson } from "../app/relay/convert.ts";
import { requestBody } from "../app/relay/fetchGraphQL.ts";
import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import { defaultServices } from "../src/host/services.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const opened: Array<Served> = [];

afterEach(async () => {
  for (const served of opened.splice(0)) {
    await served.close();
  }
});

/** Runs a search over the served /graphql's SSE to its end, and returns the stream's text. */
const search = async (served: Served, query: string) => {
  const response = await fetch(`${served.origin}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: requestBody(getRequest(searchPaletteSubscription).params, { query }),
  });
  expect(response.status).toBe(200);
  return response.text();
};

/**
 * An SSE stream's events: each `next` event's stage, echoed query, whether it has hits, and its
 * errors; any other event by its name only.
 */
const eventsOf = (text: string) =>
  text
    .split("\n\n")
    .filter((frame) => frame.trim() !== "")
    .map((frame) => {
      const event = /^event: ?(.*)$/m.exec(frame)?.[1];
      if (event !== "next") {
        return { event };
      }
      const payload = parseJson(/^data: ?(.*)$/m.exec(frame)?.[1] ?? "null");
      const data = isJsonObject(payload) ? payload["data"] : undefined;
      const search = isJsonObject(data) ? data["search"] : undefined;
      const hits = isJsonObject(search) ? search["hits"] : undefined;
      return {
        event,
        stage: isJsonObject(search) ? search["stage"] : undefined,
        query: isJsonObject(search) ? search["query"] : undefined,
        hasHits: isJsonList(hits) && hits.length > 0,
        errors: isJsonObject(payload) ? payload["errors"] : undefined,
      };
    });

/** A search for "relay" that ran its three stages, each with hits and no errors, to the end. */
const SUCCEEDED = [
  ...["TITLES", "FULL_TEXT", "RANKED"].map((stage) => ({
    event: "next",
    stage,
    query: "relay",
    hasHits: true,
    errors: undefined,
  })),
  { event: "complete" },
];

describe("the host's probe", () => {
  it("records nothing when DOCS_PROBE is off", async () => {
    const served = await serve({ services: defaultServices({ probe: false }) });
    opened.push(served);
    // The search ran its three stages to the end, each a success.
    expect(eventsOf(await search(served, "relay"))).toEqual(SUCCEEDED);
    expect(served.probe.ends()).toEqual([]);
  });

  it("records the search resolver's end when DOCS_PROBE=1", async () => {
    const served = await serve({ services: defaultServices({ probe: true }) });
    opened.push(served);
    expect(eventsOf(await search(served, "relay"))).toEqual(SUCCEEDED);
    expect(served.probe.ends()).toContainEqual({
      field: "Subscription.search",
      end: "success",
      detail: "relay",
    });
  });
});
