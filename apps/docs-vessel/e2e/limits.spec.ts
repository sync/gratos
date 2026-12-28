// The playground's limits (apps/docs/src/playground), against the running server. Vessel reads each
// request's body before the route runs, and writes the answer the route gives it, so what gives an
// operation's slot back differs from the site's own host (apps/docs/test/playground.test.ts): these
// check that every slot comes back. The server's test search index (DOCS_PROBE=1) holds a search's
// answer while /__search-gate is closed.
import { request as httpRequest } from "node:http";
import type { ClientRequest } from "node:http";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { setTimeout } from "node:timers/promises";

import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { Context, Effect } from "effect";
import { HttpServerResponse } from "effect/http";

import type { Services } from "../../docs/src/graphql.ts";
import { PLAYGROUND_LIMITS, PLAYGROUND_PATH } from "../../docs/src/playground/limits.ts";
import { answerWith } from "../lib/playground.server.ts";

const { maxConcurrent, deadlineMs, retryAfterSeconds } = PLAYGROUND_LIMITS;
/** What a test allows after the deadline: the route's 250 ms, and a slow machine. */
const MARGIN_MS = 1500;

const HELD = `{ search(query: "defer") { hits { title } } }`;
const HELD_DEFERRED = `{ page(slug: "relay") { title } ... @defer { search(query: "defer") { hits { title } } } }`;
/** Close to the largest answer the playground sends: its longest page, ten times. */
const LARGE = `{ ${Array.from({ length: 10 }, (_, index) => `p${String(index)}: page(slug: "relay") { html }`).join(" ")} }`;

const JSON_ANSWER = "application/graphql-response+json";
const MULTIPART = "multipart/mixed;incrementalSpec=v0.2, application/graphql-response+json";

const opened: Array<ClientRequest | Socket> = [];

const gate = async (request: APIRequestContext, action: "hold" | "release") => {
  expect((await request.post(`/__search-gate/${action}`)).status()).toBe(204);
};

test.beforeEach(async ({ request }) => {
  await gate(request, "hold");
});

test.afterEach(async ({ request }) => {
  for (const client of opened.splice(0)) {
    client.destroy();
  }
  await gate(request, "release");
});

interface Answer {
  readonly status: number;
  readonly retryAfter: string | undefined;
  readonly body: string;
  /** Whether the answer came whole. */
  readonly complete: boolean;
}

interface Client {
  /** The answer, once it has ended; undefined when the connection closed before one. */
  readonly answered: Promise<Answer | undefined>;
  /** What came so far. */
  readonly now: () => { readonly status: number | undefined; readonly body: string };
  readonly request: ClientRequest;
}

/** POSTs `query` on a connection of its own; `late` bytes of its body are left to the caller. */
const post = (
  origin: string,
  query: string,
  { accept = JSON_ANSWER, late = 0 }: { readonly accept?: string; readonly late?: number } = {},
): Client => {
  const body = JSON.stringify({ query });
  const request = httpRequest(`${origin}${PLAYGROUND_PATH}`, {
    method: "POST",
    agent: false,
    headers: {
      "content-type": "application/json",
      accept,
      "content-length": String(Buffer.byteLength(body) + late),
    },
  });
  opened.push(request);
  let status: number | undefined;
  let text = "";
  const answered = new Promise<Answer | undefined>((resolve) => {
    request.on("response", (response) => {
      const { statusCode = 0, headers } = response;
      status = statusCode;
      response.setEncoding("utf8");
      response.on("data", (data: string) => {
        text += data;
      });
      response.on("error", () => undefined);
      response.on("close", () => {
        resolve({
          status: statusCode,
          retryAfter: headers["retry-after"],
          body: text,
          complete: response.complete,
        });
      });
    });
    request.on("error", () => {
      resolve(undefined);
    });
  });
  request.write(body);
  if (late === 0) {
    request.end();
  }
  return { answered, now: () => ({ status, body: text }), request };
};

/**
 * Takes `count` slots, or as many as there are, and says how many: each has its first payload, and
 * its deferred part held; the others had a 429.
 */
const take = async (origin: string, count: number = maxConcurrent) => {
  const clients = Array.from({ length: count }, () =>
    post(origin, HELD_DEFERRED, { accept: MULTIPART }),
  );
  let held = 0;
  await expect
    .poll(() => {
      const refused = clients.filter(({ now }) => now().status === 429).length;
      held = clients.filter(({ now }) => now().body.includes('"title":"Relay"')).length;
      return refused + held;
    })
    .toBe(count);
  return { held, clients };
};

/** How many slots are free, which are free again after. */
const free = async (origin: string): Promise<number> => {
  const { held, clients } = await take(origin);
  for (const { request } of clients) {
    request.destroy();
  }
  await setTimeout(50);
  return held;
};

const originOf = (baseURL: string | undefined): string => new URL(baseURL ?? "").origin;

test("a ninth operation gets a 429, and a client that leaves gives its slot back", async ({
  baseURL,
}) => {
  const origin = originOf(baseURL);
  // Before their answers begin: a plain query says nothing until it is done.
  const clients = Array.from({ length: maxConcurrent }, () => post(origin, HELD));
  await expect.poll(() => free(origin)).toBe(0);
  const ninth = await post(origin, "{ __typename }").answered;
  expect(ninth?.status).toBe(429);
  expect(ninth?.retryAfter).toBe(String(retryAfterSeconds));
  expect(ninth?.body).toContain("TOO_MANY_OPERATIONS");
  for (const { request } of clients) {
    request.destroy();
  }
  // Long before their deadline.
  await expect.poll(() => free(origin), { timeout: 2000 }).toBe(maxConcurrent);
  // And one that leaves with its answer begun.
  const streams = await take(origin);
  expect(streams.held).toBe(maxConcurrent);
  for (const { request } of streams.clients) {
    request.destroy();
  }
  await expect.poll(() => free(origin), { timeout: 2000 }).toBe(maxConcurrent);
});

test("an answer read to its end has given its slot back", async ({ baseURL }) => {
  const origin = originOf(baseURL);
  expect((await take(origin, maxConcurrent - 1)).held).toBe(maxConcurrent - 1);
  // One slot left, which each of these takes in turn.
  for (let index = 0; index < 10; index += 1) {
    expect((await post(origin, "{ __typename }").answered)?.status).toBe(200);
    const multipart = await post(origin, `{ page(slug: "relay") { title ... @defer { html } } }`, {
      accept: MULTIPART,
    }).answered;
    expect(multipart?.status).toBe(200);
    expect(multipart?.complete).toBe(true);
    expect((await post(origin, "{ nope }").answered)?.status).toBe(400);
    expect((await post(origin, " ".repeat(PLAYGROUND_LIMITS.maxBodyBytes)).answered)?.status).toBe(
      413,
    );
  }
});

test("the deadline ends an operation, begun or not, and gives its slot back", async ({
  baseURL,
}) => {
  const origin = originOf(baseURL);
  const start = performance.now();
  const plain = post(origin, HELD);
  const stream = post(origin, HELD_DEFERRED, { accept: MULTIPART });
  const answers = await Promise.all([plain.answered, stream.answered]);
  const elapsed = performance.now() - start;
  expect(elapsed).toBeGreaterThan(deadlineMs - 100);
  expect(elapsed).toBeLessThan(deadlineMs + MARGIN_MS);
  expect(answers[0]?.status).toBe(504);
  expect(answers[0]?.body).toContain("DEADLINE_EXCEEDED");
  // An answer that had begun ends short, and never looks whole.
  expect(answers[1]?.status).toBe(200);
  expect(answers[1]?.body).toContain('"title":"Relay"');
  expect(answers[1]?.body).not.toContain("-----\r\n");
  expect(await free(origin)).toBe(maxConcurrent);
});

test("a client that stops reading holds its slots until the deadline at most", async ({
  baseURL,
}) => {
  test.setTimeout(45_000);
  const origin = originOf(baseURL);
  const { hostname, port, host } = new URL(origin);
  const body = JSON.stringify({ query: LARGE });
  const large = await post(origin, LARGE).answered;
  expect(large?.status).toBe(200);
  expect(large?.body.length).toBeGreaterThan(900_000);
  // Large answers asked for on one connection, and never read: they fill its buffers, so the
  // server waits to write the rest.
  const socket = connect(Number(port), hostname);
  opened.push(socket);
  socket.on("error", () => undefined);
  socket.pause();
  const start = performance.now();
  socket.write(
    [
      `POST ${PLAYGROUND_PATH} HTTP/1.1`,
      `host: ${host}`,
      "content-type: application/json",
      `accept: ${JSON_ANSWER}`,
      `content-length: ${String(Buffer.byteLength(body))}`,
      "",
      body,
    ]
      .join("\r\n")
      .repeat(maxConcurrent),
  );
  // Not for a moment, as the server works: for as long as the client reads nothing.
  await setTimeout(deadlineMs / 2);
  expect(await free(origin)).toBeLessThan(maxConcurrent);
  await setTimeout(500);
  expect(await free(origin)).toBeLessThan(maxConcurrent);
  await expect.poll(() => free(origin), { timeout: 10_000 }).toBe(maxConcurrent);
  expect(performance.now() - start).toBeLessThan(deadlineMs + MARGIN_MS + 1000);
});

test("a body still arriving takes no slot", async ({ baseURL }) => {
  const origin = originOf(baseURL);
  const slow = Array.from({ length: 2 * maxConcurrent }, () =>
    post(origin, "{ __typename }", { late: 1 }),
  );
  await setTimeout(300);
  expect(await free(origin)).toBe(maxConcurrent);
  // Each one's operation runs once its body is whole.
  for (const { request, answered } of slow) {
    request.end(" ");
    expect((await answered)?.status).toBe(200);
  }
});

test("an answer that fails as it is read gives its slot back at once", async () => {
  let taken = 0;
  // A route whose answer breaks after its first chunk.
  const answer = answerWith(Context.makeUnsafe<Services>(new Map()), () =>
    Effect.gen(function* () {
      taken += 1;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          taken -= 1;
        }),
      );
      let reads = 0;
      return HttpServerResponse.raw(
        new ReadableStream({
          pull: (controller) => {
            reads += 1;
            if (reads === 1) {
              controller.enqueue(new Uint8Array([1]));
            } else {
              controller.error(new Error("broken"));
            }
          },
        }),
      );
    }),
  );
  const response = await answer(new Request("http://127.0.0.1/", { method: "POST" }));
  expect(taken).toBe(1);
  await expect(response.arrayBuffer()).rejects.toThrow("broken");
  await expect.poll(() => taken, { timeout: 500 }).toBe(0);
});
