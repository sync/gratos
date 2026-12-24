// "Open in playground" links (docs/plan.html D7): the content pipeline links a GraphQL block to
// /playground?query=… only when the block is an operation the playground runs against the docs
// schema, so no link opens a query the playground refuses. Every link here is checked twice: its
// query passes playgroundLinkProblems (one operation, no required variable without a default, a
// request body within the limit, and playgroundProblems), and it runs on /graphql/playground,
// every payload without an error. A GraphQL block that is a schema, several operations, an
// operation that needs a variable, or an operation for another schema, has no link.
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ACCEPT_V02 } from "../app/relay/fetchGraphQL.ts";
import { readParts } from "../app/relay/multipart.ts";
import { PLAYGROUND_LIMITS, PLAYGROUND_PATH } from "../src/playground/limits.ts";
import {
  playgroundLinkProblems,
  playgroundProblems,
  playgroundSchema,
} from "../src/playground/rules.ts";
import { readIndex } from "../src/services/Content.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const repoRoot = new URL("../../../", import.meta.url);
const schema = playgroundSchema(
  readFileSync(new URL("../src/generated/schema.graphql", import.meta.url), "utf8"),
);

const ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
]);
const unescape = (text: string) =>
  text.replaceAll(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES.get(entity) ?? entity);

interface Block {
  readonly page: string;
  readonly file: string;
  /** The query its "Open in playground" link opens, if it has one. */
  readonly query: string | undefined;
}

/** Every code block of every page, with its link's query. */
const blocks: ReadonlyArray<Block> = readIndex().pages.flatMap((page) =>
  [
    ...page.html.matchAll(
      /<figure class="code-block" data-file="([^"]+)"><figcaption>([\s\S]*?)<\/figcaption>/g,
    ),
  ].map(([, file = "", caption = ""]) => {
    const href = /<a class="code-playground" href="([^"]+)">Open in playground<\/a>/.exec(
      caption,
    )?.[1];
    const url = href === undefined ? undefined : new URL(unescape(href), "http://docs.test");
    if (url !== undefined) {
      expect(url.pathname).toBe("/playground");
    }
    return {
      page: page.slug,
      file: unescape(file),
      query: url?.searchParams.get("query") ?? undefined,
    };
  }),
);

const graphqlBlocks = blocks.filter((block) => block.file.endsWith(".graphql"));
const linked = blocks.filter((block) => block.query !== undefined);

describe("Open in playground", () => {
  it("links each operation of the docs that the playground runs, and nothing else", () => {
    expect(linked.map((block) => `${block.page}: ${block.file}`)).toEqual([
      "relay-converter: apps/docs/content/snippets/RelatedPagesQuery.graphql",
      "relay-converter: apps/docs/content/snippets/ChangelogStreamQuery.graphql",
    ]);
    for (const block of graphqlBlocks) {
      const text = readFileSync(new URL(block.file, repoRoot), "utf8");
      // A block is linked exactly when the playground would run its file.
      const runs = playgroundLinkProblems(schema, text).length === 0;
      expect(block.query !== undefined, `${block.page}: ${block.file}`).toBe(runs);
      if (block.query !== undefined) {
        expect(block.query).toBe(text.trimEnd());
      }
    }
    // An operation for another schema gets none: the @stream page's example.
    expect(graphqlBlocks).toContainEqual({
      page: "stream",
      file: "apps/docs/content/snippets/ViewerFeedQuery.graphql",
      query: undefined,
    });
  });

  it("links no block of several operations, and none whose request body would be over the limit", () => {
    const two = `query A { page(slug: "relay") { title } }\nquery B { page(slug: "unions") { title } }`;
    // The server would run each operation, but Run sends no operationName.
    expect(playgroundProblems(schema, two)).toEqual([]);
    expect(playgroundLinkProblems(schema, two)).toEqual([
      "it has 2 operations; a link runs its only one, and sends no operationName",
    ]);
    // Few tokens, but a body Run would send over the playground's 32 KiB.
    const big = `query Big { search(query: "${"x".repeat(33 * 1024)}") { query } }`;
    expect(playgroundProblems(schema, big)).toEqual([]);
    const bytes = new TextEncoder().encode(JSON.stringify({ query: big })).byteLength;
    expect(playgroundLinkProblems(schema, big)).toEqual([
      `its request body is ${String(bytes)} bytes; the limit is ${String(PLAYGROUND_LIMITS.maxBodyBytes)}`,
    ]);
    // A schema, or fragments alone, are not an operation to link.
    expect(playgroundLinkProblems(schema, "type Query { a: Int }")).toEqual([
      expect.stringMatching(/^Syntax Error: /),
    ]);
    expect(playgroundLinkProblems(schema, "fragment F on Page { title }")).toEqual([
      "it has 0 operations; a link runs its only one, and sends no operationName",
    ]);
    expect(playgroundLinkProblems(schema, `{ page(slug: "relay") { title } }`)).toEqual([]);
  });

  it("links no operation with a required variable that has no default (Run sends no variables)", () => {
    const required = `query Page($slug: String!) { page(slug: $slug) { title } }`;
    // The server would run it, given the variable; a link's Run sends none, and is refused.
    expect(playgroundProblems(schema, required)).toEqual([]);
    expect(playgroundLinkProblems(schema, required)).toEqual([
      "its variable $slug is required and has no default; a link sends no variables",
    ]);
    // A nullable variable, or a required one with a default, needs nothing from the link.
    for (const text of [
      `query Pages($first: Int) { pages(first: $first) { edges { cursor } } }`,
      `query Page($slug: String! = "relay") { page(slug: $slug) { title } }`,
    ]) {
      expect(playgroundLinkProblems(schema, text), text).toEqual([]);
    }
  });

  describe("each linked query runs on the playground", () => {
    let served: Served;
    beforeAll(async () => {
      served = await serve();
    });
    afterAll(async () => {
      await served.close();
    });

    it.each(linked.map((block) => [block.file, block.query ?? ""] as const))(
      "%s",
      async (_file, query) => {
        expect(playgroundProblems(schema, query)).toEqual([]);
        const response = await fetch(`${served.origin}${PLAYGROUND_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: ACCEPT_V02 },
          body: JSON.stringify({ query }),
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toMatch(/^multipart\/mixed/);
        const parts: Array<unknown> = [];
        for await (const part of readParts(response)) {
          parts.push(JSON.parse(part));
        }
        expect(parts.length).toBeGreaterThan(1);
        expect(parts.at(-1)).toMatchObject({ hasNext: false });
        for (const part of parts) {
          expect(part).not.toHaveProperty("errors");
          expect(JSON.stringify(part)).not.toContain('"errors"');
        }
      },
    );
  });
});
