// Upstream facts (docs/plan.html F3): the raw gqqql behaviour behind each workaround in the engine
// folder. Each test fails when gqqql changes the behaviour, and its message names the workaround to
// review then. Run them after every upgrade (AGENTS.md, "Upgrading a pinned dependency").
import { parse } from "@dblechoc/gqqql/query-parser";
import { createGraphQL } from "@dblechoc/gqqql/runtime";
import { parseSchema } from "@dblechoc/gqqql/schema-parser";
import { describe, expect, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import { makeSchema } from "./support/schema.ts";

const review = (workaround: string) =>
  `An upstream fact changed: review the workaround in ${workaround}`;

const engine = createGraphQL({ features: { incrementalDelivery: true } });
const { schema } = buildEngineSchema(
  makeSchema(`
    directive @stream(if: Boolean! = true, label: String, initialCount: Int! = 0) on FIELD
    type Query { list: [Int] }`),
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

  it("the schema parser refuses a type extension", () => {
    expect(
      () => parseSchema("type Query { a: Int } extend type Query { b: Int }"),
      review("src/engine/schema.ts, parseSchemaExtension"),
    ).toThrow();
  });
});
