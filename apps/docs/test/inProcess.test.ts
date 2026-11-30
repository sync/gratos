// The loader's in-process query (docs/plan.html, "The SSR contract", "In process means through
// the route"): it runs in the document request's Effect context, so its spans share the
// document's trace; and it is tied to the document request's signal, so a client that leaves
// aborts it, and the resolver sees the abort kind `client` (F5).
import { afterEach, describe, expect, it } from "vitest";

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
    const response = await fetch(`${served.origin}/demo/relay`);
    expect(response.status).toBe(200);
    await response.text();

    const documents = tracer.named("GET");
    expect(documents).toHaveLength(1);
    const document = documents[0];
    const operation = await until(() => tracer.named("graphql demoQuery")[0]);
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
    const served = await serve({
      tracing: tracer.layer,
      delays: { slowMs: 20_000, stepMs: 20_000, detailMs: 20_000 },
    });
    opened.push(served);
    const client = new AbortController();
    const pending = fetch(`${served.origin}/demo/relay`, { signal: client.signal });
    // The loader's query is running: the slow resolver has started.
    await until(() => tracer.named("resolve DemoPage.readingTime")[0], {
      message: "the slow resolver never started",
    });
    client.abort();
    await expect(pending).rejects.toThrow();
    const ended = await until(
      () => served.probe.ends().find((end) => end.field === "DemoPage.readingTime"),
      { message: "the slow resolver never ended" },
    );
    expect(ended.end).toBe("client");
    // So did the streamed item being resolved (graphql-js completes streamed items one by one),
    // and every resolver the query started ended the same way.
    await until(() => served.probe.ends().find((end) => end.field === "DemoSection.text"), {
      message: "the streamed item's resolver never ended",
    });
    expect(new Set(served.probe.ends().map((end) => end.end))).toEqual(new Set(["client"]));
  });
});
