// The playground's fetcher (app/playground/run.ts): it hands over each payload as it arrives,
// numbered and timed, as the server sent it (indented, never converted for Relay), and says
// whether the response was complete.
import { describe, expect, it } from "vitest";

import { ACCEPT_V02 } from "../app/relay/fetchGraphQL.ts";
import { PLAYGROUND_ENDPOINT, parseVariables, runQuery } from "../app/playground/run.ts";
import type { Payload } from "../app/playground/run.ts";

const encoder = new TextEncoder();

/** gratos-server's framing: the body starts with a delimiter, and every part ends with one. */
const START = "\r\n---";
const part = (value: unknown) =>
  `\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(value)}\r\n---`;
const END = "--\r\n";

/** A response whose body the test writes, chunk by chunk. */
const controlled = (contentType: string) => {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c;
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { "content-type": contentType } }),
    write: (text: string) => controller?.enqueue(encoder.encode(text)),
    end: () => controller?.close(),
  };
};

const MULTIPART = 'multipart/mixed; boundary="-"; incrementalSpec=v0.2';

/** Waits until `check` holds, a microtask turn at a time. */
const settled = async (check: () => boolean) => {
  for (let turn = 0; turn < 100 && !check(); turn += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  expect(check()).toBe(true);
};

describe("runQuery", () => {
  it("posts the query as text with the app's Accept, and hands each payload over as it arrives, with an unlabeled @defer", async () => {
    const wire = controlled(MULTIPART);
    let clock = 0;
    const sent: Array<{ readonly url: string; readonly init: RequestInit | undefined }> = [];
    const payloads: Array<Payload> = [];
    const query = `{ page(slug: "relay") { title ... @defer { html } } }`;
    const ran = runQuery({
      query,
      variables: { slug: "relay" },
      fetch: (url, init) => {
        sent.push({ url: String(url), init });
        clock = 12;
        return Promise.resolve(wire.response);
      },
      now: () => clock,
      onHead: () => {},
      onPayload: (payload) => {
        payloads.push(payload);
      },
    });
    const initial = {
      data: { page: { title: "Relay" } },
      pending: [{ id: "0", path: ["page"] }],
      hasNext: true,
    };
    clock = 20;
    wire.write(START + part(initial));
    // The part ends with its delimiter: it is handed over at once.
    await settled(() => payloads.length === 1);
    expect(payloads[0]).toEqual({ n: 1, ms: 20, text: JSON.stringify(initial, null, 2) });
    const subsequent = {
      incremental: [{ id: "0", data: { html: "<p>…</p>" } }],
      completed: [{ id: "0" }],
      hasNext: false,
    };
    clock = 350;
    wire.write(part(subsequent) + END);
    wire.end();
    expect(await ran).toEqual({ payloads: 2, complete: true, ms: 350 });
    expect(payloads[1]).toEqual({ n: 2, ms: 350, text: JSON.stringify(subsequent, null, 2) });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(PLAYGROUND_ENDPOINT);
    expect(sent[0]?.init?.method).toBe("POST");
    expect(new Headers(sent[0]?.init?.headers).get("accept")).toBe(ACCEPT_V02);
    expect(JSON.parse(String(sent[0]?.init?.body))).toEqual({
      query,
      variables: { slug: "relay" },
    });
  });

  it("says a multipart response that ends before hasNext: false was cut short", async () => {
    const wire = controlled(MULTIPART);
    const ran = runQuery({
      query: "{ __typename }",
      fetch: () => Promise.resolve(wire.response),
      onHead: () => {},
      onPayload: () => {},
    });
    wire.write(
      START + part({ data: { page: null }, pending: [{ id: "0", path: [] }], hasNext: true }),
    );
    wire.end();
    expect(await ran).toMatchObject({ payloads: 1, complete: false });
  });

  it("reads a single result, and an error answer, as one payload", async () => {
    for (const [status, body] of [
      [200, { data: { __typename: "Query" } }],
      [429, { errors: [{ message: "busy", extensions: { code: "TOO_MANY_OPERATIONS" } }] }],
    ] as const) {
      let head: unknown;
      const payloads: Array<Payload> = [];
      const ran = await runQuery({
        query: "{ __typename }",
        fetch: () =>
          Promise.resolve(
            new Response(JSON.stringify(body), {
              status,
              headers: { "content-type": "application/graphql-response+json; charset=utf-8" },
            }),
          ),
        onHead: (received) => {
          head = received;
        },
        onPayload: (payload) => {
          payloads.push(payload);
        },
      });
      expect(head).toMatchObject({ status });
      expect(ran).toMatchObject({ payloads: 1, complete: true });
      expect(payloads.map((payload) => payload.text)).toEqual([JSON.stringify(body, null, 2)]);
    }
  });
});

describe("parseVariables", () => {
  it("takes nothing, or a JSON object", () => {
    expect(parseVariables("  ")).toEqual({ ok: true, value: undefined });
    expect(parseVariables('{ "slug": "relay" }')).toEqual({ ok: true, value: { slug: "relay" } });
    expect(parseVariables("[1]")).toMatchObject({ ok: false });
    expect(parseVariables("{ slug: relay }")).toMatchObject({ ok: false });
  });
});
