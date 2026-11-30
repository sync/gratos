// The loader's in-process query (docs/plan.html, "The SSR contract", "In process means through
// the route"): it runs in the document request's Effect context, so its spans share the
// document's trace; and it is tied to the document request's signal, so a client that leaves
// aborts it, and the resolvers it started see the abort kind `client` (F5): a deferred fragment's,
// and a streamed item's.
import { afterEach, describe, expect, it } from "vitest";

import { heldSchema } from "./support/held.ts";
import { serve, until } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";
import { recordingTracer } from "./support/tracer.ts";

const opened: Array<Served> = [];

afterEach(async () => {
  for (const served of opened.splice(0)) {
    await served.close();
  }
});

describe("the loader's in-process query", () => {
  it("has the document request's trace id", async () => {
    const tracer = recordingTracer();
    const served = await serve({ tracing: tracer.layer });
    opened.push(served);
    const response = await fetch(`${served.origin}/docs/relay`);
    expect(response.status).toBe(200);
    await response.text();

    const documents = tracer.named("GET");
    expect(documents).toHaveLength(1);
    const document = documents[0];
    const operation = await until(() => tracer.named("graphql pageQuery")[0]);
    expect(operation.traceId).toBe(document?.traceId);
    // The operation span hangs below the document's HTTP span, and so do the resolvers.
    expect(document === undefined ? [] : tracer.descendantsOf(document)).toContain(operation);
    const resolvers = tracer.spans.filter((span) => span.name.startsWith("resolve "));
    expect(resolvers.length).toBeGreaterThan(0);
    expect(new Set(resolvers.map((span) => span.traceId))).toEqual(new Set([document?.traceId]));
    // No HTTP span of its own: the query never left the process.
    expect(tracer.named("POST")).toEqual([]);
  });

  it("is aborted with the document request, and the resolver sees the abort kind client", async () => {
    const tracer = recordingTracer();
    // The page's deferred related pages never resolve: the loader waits for them.
    const served = await serve({ tracing: tracer.layer, schema: heldSchema("Page", "related") });
    opened.push(served);
    const client = new AbortController();
    const pending = fetch(`${served.origin}/docs/relay`, { signal: client.signal });
    // The loader's query is running: the held resolver has started.
    await until(() => tracer.named("resolve Page.related")[0], {
      message: "the held resolver never started",
    });
    client.abort();
    await expect(pending).rejects.toThrow();
    const ended = await until(
      () => served.probe.ends().find((end) => end.field === "Page.related"),
      { message: "the held resolver never ended" },
    );
    expect(ended.end).toBe("client");
    expect(served.probe.ends()).toEqual([{ field: "Page.related", end: "client" }]);
  });

  it("is aborted mid-stream with the document request, and the streamed item's resolver sees the abort kind client", async () => {
    const tracer = recordingTracer();
    // The changelog's first streamed entry (its second edge: the first is in the initial payload,
    // initial_count: 1) never resolves: the loader waits for it. Its path is changelog > edges >
    // index > node.
    const served = await serve({
      tracing: tracer.layer,
      schema: heldSchema("ChangelogEntryEdge", "node", (info) => info.path.prev?.key === 1),
    });
    opened.push(served);
    const client = new AbortController();
    const pending = fetch(`${served.origin}/changelog`, { signal: client.signal });
    // The stream is running: the held item's resolver has started (the other edges' nodes resolve
    // at once, with no span).
    await until(() => tracer.named("resolve ChangelogEntryEdge.node")[0], {
      message: "the streamed item's resolver never started",
    });
    client.abort();
    await expect(pending).rejects.toThrow();
    const ended = await until(
      () => served.probe.ends().find((end) => end.field === "ChangelogEntryEdge.node"),
      { message: "the streamed item's resolver never ended" },
    );
    expect(ended.end).toBe("client");
    expect(served.probe.ends()).toEqual([{ field: "ChangelogEntryEdge.node", end: "client" }]);
  });
});
