// The fetch function (app/relay/fetchGraphQL.ts) on multipart bodies: a response that closes
// after its last part completes, and one whose body ends while a part still said hasNext: true
// (a truncated response) fails instead.
import type { GraphQLResponse } from "relay-runtime";
import { getRequest } from "relay-runtime";
import { describe, expect, it } from "vitest";

import { createFetch } from "../app/relay/fetchGraphQL.ts";
import pageQuery from "../src/generated/relay/pageQuery.graphql.ts";

const { params } = getRequest(pageQuery);

/** One part of a multipart/mixed body (boundary "-"), with its delimiter before it. */
const part = (json: unknown) =>
  `\r\n---\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(json)}`;

/** A fetch that answers with `body` as a multipart/mixed response. */
const multipart = (body: string) => () =>
  Promise.resolve(
    new Response(body, {
      status: 200,
      headers: { "content-type": 'multipart/mixed; boundary="-"; deferSpec=20220824' },
    }),
  );

/** Runs the fetch function to its end: the payloads, then how it ended. */
const run = (doFetch: typeof fetch) =>
  new Promise<{ payloads: Array<GraphQLResponse>; error?: Error }>((resolve) => {
    const payloads: Array<GraphQLResponse> = [];
    createFetch({ url: "/graphql", fetch: doFetch })(params, { slug: "relay" }).subscribe({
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

const first = { data: { page: { title: "Relay" } }, hasNext: true };
const last = {
  incremental: [{ data: { readingTime: "1 min read" }, path: ["page"], label: "time" }],
  hasNext: false,
};

describe("the fetch function", () => {
  it("completes after the part that says hasNext: false", async () => {
    const result = await run(multipart(`${part(first)}${part(last)}\r\n-----\r\n`));
    expect(result.error).toBeUndefined();
    expect(result.payloads).toHaveLength(2);
  });

  it("fails when the body ends after a part that says hasNext: true", async () => {
    // The body closes cleanly, or ends after the next delimiter: the first part was read.
    for (const body of [`${part(first)}\r\n-----\r\n`, `${part(first)}\r\n---\r\n`]) {
      const result = await run(multipart(body));
      expect(result.payloads).toEqual([{ data: { page: { title: "Relay" } } }]);
      expect(result.error?.message).toMatch(/ended before its last part/);
    }
    // The body ends inside the first part: no part was read.
    const cut = await run(multipart(part(first)));
    expect(cut.payloads).toEqual([]);
    expect(cut.error?.message).toMatch(/ended before its last part/);
  });
});
