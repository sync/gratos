// "Open in playground" links (docs/plan.html D7): the content pipeline links a GraphQL block to
// /playground?query=… only when the block is an operation the playground runs against the docs
// schema, so no link opens a query the playground refuses. Every link here is checked twice: its
// query passes playgroundProblems, and it runs on /graphql/playground, every payload without an
// error. A GraphQL block that is a schema, or an operation for another schema, has no link.
import { readFileSync } from "node:fs";

import { buildSchema } from "graphql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ACCEPT } from "../app/relay/fetchGraphQL.ts";
import { readParts } from "../app/relay/multipart.ts";
import { PLAYGROUND_PATH } from "../src/playground/limits.ts";
import { playgroundProblems } from "../src/playground/rules.ts";
import { readIndex } from "../src/services/Content.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

const repoRoot = new URL("../../../", import.meta.url);
const schema = buildSchema(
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
      const runs = /^\s*(?:query|\{)/.test(text) && playgroundProblems(schema, text).length === 0;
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
          headers: { "content-type": "application/json", accept: ACCEPT },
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
