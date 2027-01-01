// Upstream facts (docs/plan.html F3): the raw gqqql behaviour behind each workaround in the engine
// folder. Each test fails when gqqql changes the behaviour, and its message names the workaround to
// review then. Run them after every upgrade (AGENTS.md, "Upgrading a pinned dependency").
import { Kind } from "@gqqql/ast";
import { parse } from "@gqqql/query-parser";
import { createGraphQL } from "@gqqql/runtime";
import { parseSchema } from "@gqqql/schema-parser";
import { describe, expect, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import { makeSchema } from "./support/schema.ts";

const review = (workaround: string) =>
  `An upstream fact changed: review the workaround in ${workaround}`;

/** The Boolean literals in a parsed document. */
const booleans = (node: unknown): ReadonlyArray<unknown> => {
  if (typeof node !== "object" || node === null) {
    return [];
  }
  return "kind" in node && node.kind === Kind.Boolean
    ? [node]
    : Object.values(node).flatMap(booleans);
};

const engine = createGraphQL({ features: { incrementalDelivery: true } });
const { schema } = buildEngineSchema(
  makeSchema(`
    directive @stream(if: Boolean! = true, label: String, initialCount: Int! = 0) on FIELD
    type Query { list: [Int] }`),
);

const { schema: failing } = buildEngineSchema(
  makeSchema(`
    directive @defer(if: Boolean! = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT
    type Query { must: Int! later: Int }`),
);

describe("upstream facts", () => {
  it("a stream's items say where they start in a subPath, which the incremental format lacks", async () => {
    const payloads = await engine.executeIncrementally({
      schema,
      document: parse("{ list @stream(initialCount: 1) }"),
      root: { list: [1, 2] },
    });
    if (!(Symbol.asyncIterator in payloads)) {
      throw new Error("not incremental");
    }
    const starts: Array<unknown> = [];
    for await (const { incremental } of payloads) {
      for (const entry of incremental ?? []) {
        starts.push(entry.subPath);
      }
    }
    expect(starts, review("src/engine/errors.ts, incrementalEntry")).toEqual([[1]]);
  });

  it("a fragment that a failure beside it ends is completed with no error", async () => {
    const payloads = await engine.executeIncrementally({
      schema: failing,
      document: parse('{ ... @defer(label: "F") { must } ... @defer(label: "D") { later } }'),
      root: { must: null, later: new Promise(() => {}) },
    });
    if (!(Symbol.asyncIterator in payloads)) {
      throw new Error("not incremental");
    }
    expect(payloads, review("src/engine/dropped.ts, reportDropped")).toMatchObject({
      delivery: { pruneInvalidated: expect.any(Function) },
    });
    const ends: Array<unknown> = [];
    for await (const { completed } of payloads) {
      ends.push(...(completed ?? []).map(({ id, errors }) => [id, errors?.length]));
    }
    expect(ends, review("src/engine/dropped.ts")).toEqual([
      ["0", 1],
      ["1", undefined],
    ]);
  });

  it.each(["true", "false"])("the parsers share one node for every %s", (literal) => {
    const [inQuery] = booleans(parse(`{ a(b: ${literal}) }`));
    const [inSdl] = booleans(parseSchema(`type Query { a(b: Boolean = ${literal}): Int }`));
    expect(inQuery).toBeDefined();
    expect(inQuery === inSdl, review("src/engine/schema.ts, parseTypeDefs")).toBe(true);
  });

  it("the schema parser refuses a type extension", () => {
    expect(
      () => parseSchema("type Query { a: Int } extend type Query { b: Int }"),
      review("src/engine/schema.ts, parseSchemaExtension"),
    ).toThrow();
  });
});
