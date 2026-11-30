// A deploy that drops nothing (docs/plan.html D8, "Done when"): SIGTERM to a production start
// (`node src/host.ts` over the build, as the container runs it) while a page render, a query, a
// multipart response and an SSE stream are open. The search gate (DOCS_PROBE=1) holds each of
// them on Query.search's answer or the subscription's second stage, and opens by itself a while
// after the signal (/__search-gate/hold?releaseAfterMs). Then:
// - the SSE stream ends at once, without `event: complete` (its client subscribes again);
// - the page, the query and the multipart response complete, whole, once the gate opens;
// - the process exits right after them, long before the 15 s graceful-shutdown timeout.
import { spawn } from "node:child_process";
import { createServer } from "node:net";

import { getRequest } from "relay-runtime";
import { describe, expect, it } from "vitest";

import searchPaletteSubscription from "../src/generated/relay/searchPaletteSubscription.graphql.ts";
import searchQuery from "../src/generated/relay/searchQuery.graphql.ts";
import { appDir, until } from "./support/serve.ts";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });
  });

/** Reads a body to its end, noting when `seen(text)` first held and when the body ended. */
const reading = (body: ReadableStream<Uint8Array> | null, seen: (text: string) => boolean) => {
  const first = Promise.withResolvers<void>();
  const done = (async () => {
    const reader = body?.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let ok = true;
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array> | undefined;
      try {
        chunk = await reader?.read();
      } catch {
        ok = false;
        break;
      }
      if (chunk === undefined || chunk.done) {
        break;
      }
      text += decoder.decode(chunk.value, { stream: true });
      if (seen(text)) {
        first.resolve();
      }
    }
    first.resolve();
    return { text, ok, endedAt: performance.now() };
  })();
  return { first: first.promise, done };
};

/** The JSON body of a GraphQL POST. */
const post = (body: unknown, accept: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", accept },
  body: JSON.stringify(body),
});

const persisted = (artifact: Parameters<typeof getRequest>[0], variables: unknown) => {
  const { params } = getRequest(artifact);
  return { documentId: params.id, operationName: params.name, variables };
};

/** A page, then a search deferred (the playground takes any query as text). */
const DEFERRED = `query Deferred {
  page(slug: "relay") { title }
  ... @defer { search(query: "defer") { hits { title } } }
}`;

/** How long after the hold the gate opens by itself: well after the signal. */
const RELEASE_AFTER_MS = 2500;

describe("SIGTERM to a production start", () => {
  it("ends the SSE stream at once, completes the page, the query and the multipart response, and exits without waiting out the grace period", async () => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ["src/host.ts"], {
      cwd: appDir,
      env: {
        ...process.env,
        OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
        PORT: String(port),
        DOCS_PROBE: "1",
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    const exited = new Promise<{ readonly at: number; readonly code: number | null }>((resolve) => {
      child.once("exit", (code) => {
        resolve({ at: performance.now(), code });
      });
    });
    try {
      await until(
        async () => {
          const response = await fetch(`${origin}/healthz`).catch(() => undefined);
          return response?.status === 200 ? true : undefined;
        },
        { timeoutMs: 20_000, message: "the production start never answered /healthz" },
      );
      const hold = await fetch(`${origin}/__search-gate/hold?releaseAfterMs=${RELEASE_AFTER_MS}`, {
        method: "POST",
      });
      expect(hold.status).toBe(204);
      const heldFrom = performance.now();

      const page = fetch(`${origin}/search?q=relay`).then((response) => ({
        status: response.status,
        body: reading(response.body, () => false),
      }));
      const query = fetch(
        `${origin}/graphql`,
        post(persisted(searchQuery, { query: "relay" }), "application/graphql-response+json"),
      ).then((response) => ({
        status: response.status,
        body: reading(response.body, () => false),
      }));
      const multipart = await fetch(
        `${origin}/graphql/playground`,
        post({ query: DEFERRED }, "multipart/mixed; incrementalSpec=v0.2"),
      );
      expect(multipart.status).toBe(200);
      const multipartBody = reading(multipart.body, (text) => text.includes('"pending"'));
      const sse = await fetch(
        `${origin}/graphql`,
        post(persisted(searchPaletteSubscription, { query: "relay" }), "text/event-stream"),
      );
      expect(sse.status).toBe(200);
      const sseBody = reading(sse.body, (text) => text.includes("event: next"));
      await Promise.all([multipartBody.first, sseBody.first]);
      // All four are held at the gate: the page's loader, the query, the deferred search and
      // the subscription's second stage.
      await until(
        async () => {
          const response = await fetch(`${origin}/__search-gate`);
          const parsed: unknown = await response.json();
          const held =
            typeof parsed === "object" &&
            parsed !== null &&
            "held" in parsed &&
            typeof parsed.held === "number"
              ? parsed.held
              : 0;
          return held >= 4 ? true : undefined;
        },
        { timeoutMs: 5000, message: "the four requests were never all held" },
      );

      const signalledAt = performance.now();
      expect(signalledAt - heldFrom).toBeLessThan(RELEASE_AFTER_MS);
      child.kill("SIGTERM");

      // The SSE stream ends at once, cleanly, without event: complete, while the others are
      // still held.
      const stream = await sseBody.done;
      expect(stream.ok).toBe(true);
      expect(stream.endedAt - signalledAt).toBeLessThan(1000);
      expect(stream.endedAt - heldFrom).toBeLessThan(RELEASE_AFTER_MS);
      expect(stream.text).toContain("event: next");
      expect(stream.text).not.toContain("event: complete");

      // The page, the query and the multipart response complete, whole.
      const [pageResult, queryResult] = await Promise.all([page, query]);
      expect(pageResult.status).toBe(200);
      const html = await pageResult.body.done;
      expect(html.ok).toBe(true);
      expect(html.text).toContain("</html>");
      expect(html.endedAt - heldFrom).toBeGreaterThanOrEqual(RELEASE_AFTER_MS - 50);
      expect(queryResult.status).toBe(200);
      const answer = await queryResult.body.done;
      expect(answer.ok).toBe(true);
      expect(answer.text).toContain('"search"');
      expect(answer.text).not.toContain('"errors"');
      const parts = await multipartBody.done;
      expect(parts.ok).toBe(true);
      expect(parts.text).toContain('"hasNext":false');
      expect(parts.text.trimEnd().endsWith("-----")).toBe(true);

      // The process exits right after them: not after the 15 s graceful-shutdown timeout.
      // Kept-alive connections close as their responses finish, so it exits within a second of
      // the last one (a client would keep an idle connection for seconds).
      const { at } = await exited;
      const last = Math.max(html.endedAt, answer.endedAt, parts.endedAt);
      expect(at - last).toBeLessThan(1000);
      expect(at - signalledAt).toBeLessThan(15_000);
    } finally {
      child.kill("SIGKILL");
      await exited;
    }
  }, 40_000);
});
