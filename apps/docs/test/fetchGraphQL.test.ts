// The fetch function (app/relay/fetchGraphQL.ts) on multipart bodies: it asks for Relay's own
// payloads, then the standard format, reads whichever format the Content-Type
// names (Relay's payloads passed through), reports a failed stream, completes after the last
// part, and fails a response whose body ends before a part says it is the last (a truncated
// response).
import type { GraphQLResponse } from "relay-runtime";
import { getRequest } from "relay-runtime";
import { describe, expect, it } from "vitest";

import type { Failure } from "../app/relay/convert.ts";
import { ACCEPT, createFetch } from "../app/relay/fetchGraphQL.ts";
import fixtureQuery from "../src/generated/relay-test/fixtureQuery.graphql.ts";
import { persisted } from "./support/fixtures.ts";

const { params } = getRequest(persisted(fixtureQuery));

/** One part of a multipart/mixed body (boundary "-"), with its delimiter before it. */
const part = (json: unknown) =>
  `\r\n---\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(json)}`;

/** A fetch that answers with `body` as a multipart/mixed response in `format`, keeping each request. */
const multipart = (body: string, format = "incrementalSpec=v0.2") => {
  const requests: Array<RequestInit | undefined> = [];
  const doFetch = (_url: string | URL | Request, init?: RequestInit) => {
    requests.push(init);
    return Promise.resolve(
      new Response(body, {
        status: 200,
        headers: { "content-type": `multipart/mixed; boundary="-"; ${format}` },
      }),
    );
  };
  return Object.assign(doFetch, { requests });
};

/** Runs the fetch function to its end: the payloads, then how it ended. */
const run = (doFetch: typeof fetch, onFailure?: (failure: Failure) => void) =>
  new Promise<{ payloads: Array<GraphQLResponse>; error?: Error }>((resolve) => {
    const payloads: Array<GraphQLResponse> = [];
    createFetch({ url: "/graphql", fetch: doFetch, onFailure })(params, {
      slug: "relay",
    }).subscribe({
      next: (payload) => {
        payloads.push(payload);
      },
      complete: () => {
        resolve({ payloads });
      },
      error: (error: Error) => {
        resolve({ payloads, error });
      },
    });
  });

const first = {
  data: { fixturePage: { title: "Relay" } },
  pending: [{ id: "0", path: ["fixturePage"], label: "time" }],
  hasNext: true,
};
const last = {
  incremental: [{ id: "0", data: { readingTime: "1 min read" } }],
  completed: [{ id: "0" }],
  hasNext: false,
};

describe("the fetch function", () => {
  it("passes Relay's own payloads through, reports their failures, and ends at hasNext: false", async () => {
    const doFetch = multipart(
      [
        part([{ data: { fixturePage: { sections: [] } } }]),
        part([{ data: { heading: "Node" }, label: "s", path: ["fixturePage", "sections", 0] }]),
        part([
          {
            data: null,
            extensions: {},
            failures: [
              {
                label: "s",
                path: ["fixturePage", "sections"],
                errors: [{ message: "source failed", path: ["fixturePage", "sections"] }],
              },
            ],
            hasNext: false,
          },
        ]),
        "\r\n-----\r\n",
      ].join(""),
      "incrementalSpec=relay",
    );
    const failures: Array<Failure> = [];
    const result = await run(doFetch, (failure) => {
      failures.push(failure);
    });
    expect(result.error).toBeUndefined();
    expect(result.payloads).toEqual([
      { data: { fixturePage: { sections: [] } } },
      { data: { heading: "Node" }, label: "s", path: ["fixturePage", "sections", 0] },
      // A payload Relay skips: data null, extensions, no errors.
      { data: null, extensions: {} },
    ]);
    expect(failures).toEqual([
      {
        label: "s",
        path: ["fixturePage", "sections"],
        errors: [{ message: "source failed", path: ["fixturePage", "sections"] }],
      },
    ]);
  });

  it("fails a body of Relay's payloads that ends before hasNext: false", async () => {
    const cut = await run(
      multipart(
        `${part([{ data: { fixturePage: { title: "Relay" } } }])}\r\n-----\r\n`,
        "incrementalSpec=relay",
      ),
    );
    expect(cut.payloads).toEqual([{ data: { fixturePage: { title: "Relay" } } }]);
    expect(cut.error?.message).toMatch(/ended before its last part/);
  });

  it("hands Relay the server's own last errors payload, which ends the operation with its message", async () => {
    const result = await run(
      multipart(
        `${part([{ data: { fixturePage: { title: "Relay" } } }])}${part([{ errors: [{ message: "the source failed" }], hasNext: false }])}\r\n-----\r\n`,
        "incrementalSpec=relay",
      ),
    );
    expect(result.payloads).toEqual([
      { data: { fixturePage: { title: "Relay" } } },
      { errors: [{ message: "the source failed" }] },
    ]);
    expect(result.error).toBeUndefined();
  });

  it("reads the standard format, reporting a failed stream", async () => {
    const doFetch = multipart(
      [
        part({
          data: { fixturePage: { sections: [] } },
          pending: [{ id: "0", path: ["fixturePage", "sections"], label: "s" }],
          hasNext: true,
        }),
        part({ incremental: [{ id: "0", items: [{ heading: "Node" }] }], hasNext: true }),
        part({
          completed: [
            { id: "0", errors: [{ message: "source failed", path: ["fixturePage", "sections"] }] },
          ],
          hasNext: false,
        }),
        "\r\n-----\r\n",
      ].join(""),
      "incrementalSpec=v0.2",
    );
    const failures: Array<Failure> = [];
    const result = await run(doFetch, (failure) => {
      failures.push(failure);
    });
    expect(result.error).toBeUndefined();
    expect(result.payloads).toEqual([
      { data: { fixturePage: { sections: [] } } },
      { data: { heading: "Node" }, label: "s", path: ["fixturePage", "sections", 0] },
    ]);
    expect(failures).toEqual([
      {
        label: "s",
        path: ["fixturePage", "sections"],
        errors: [{ message: "source failed", path: ["fixturePage", "sections"] }],
      },
    ]);
  });

  it("also offers the standard format, at a lower quality, and reads it with its converter", async () => {
    // A server that does not send Relay's payloads.
    const doFetch = multipart(`${part(first)}${part(last)}\r\n-----\r\n`);
    const result = await run(doFetch);
    const accept = new Headers(doFetch.requests[0]?.headers).get("accept") ?? "";
    expect(accept).toBe(ACCEPT);
    expect(accept.split(/\s*,\s*/)).toEqual([
      "multipart/mixed; incrementalSpec=relay",
      "multipart/mixed; incrementalSpec=v0.2; q=0.9",
      "application/graphql-response+json",
      "application/json",
    ]);
    expect(result.error).toBeUndefined();
    expect(result.payloads).toEqual([
      { data: { fixturePage: { title: "Relay" } } },
      {
        data: { title: "Relay", readingTime: "1 min read" },
        label: "time",
        path: ["fixturePage"],
      },
    ]);
  });

  it("completes after the part that says hasNext: false", async () => {
    const result = await run(multipart(`${part(first)}${part(last)}\r\n-----\r\n`));
    expect(result.error).toBeUndefined();
    expect(result.payloads).toHaveLength(2);
  });

  it("fails when the body ends after a part that says hasNext: true", async () => {
    // The body closes cleanly, or ends after the next delimiter: the first part was read.
    for (const body of [`${part(first)}\r\n-----\r\n`, `${part(first)}\r\n---\r\n`]) {
      const result = await run(multipart(body));
      expect(result.payloads).toEqual([{ data: { fixturePage: { title: "Relay" } } }]);
      expect(result.error?.message).toMatch(/ended before its last part/);
    }
    // The body ends inside the first part: no part was read.
    const cut = await run(multipart(part(first)));
    expect(cut.payloads).toEqual([]);
    expect(cut.error?.message).toMatch(/ended before its last part/);
  });
});
