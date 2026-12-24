// Upstream facts (docs/plan.html F3): the raw gqqql behaviour behind each workaround in the engine
// folder. Each test fails when gqqql changes the behaviour, and its message names the workaround to
// review then. Run them after every upgrade (AGENTS.md, "Upgrading a pinned dependency").
import { parse } from "@dblechoc/gqqql/query-parser";
import { createGraphQL } from "@dblechoc/gqqql/runtime";
import { parseSchema } from "@dblechoc/gqqql/schema-parser";
import { validate } from "@dblechoc/gqqql/validation";
import { describe, expect, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import { gate, sleep } from "./support/http.ts";
import { makeSchema } from "./support/schema.ts";

const review = (workaround: string) =>
  `An upstream fact changed: review the workaround in ${workaround}`;

const engine = createGraphQL({ features: { incrementalDelivery: true } });
const { schema } = buildEngineSchema(
  makeSchema(`
    directive @stream(if: Boolean! = true, label: String, initialCount: Int! = 0) on FIELD
    type Query { list: [Int] }
    type Subscription { tick: Int }`),
);

describe("upstream facts", () => {
  it("subscribe() does not settle when its signal aborts while the source is opening", async () => {
    const controller = new AbortController();
    const source = gate();
    const opened = engine.subscribe({
      schema,
      document: parse("subscription { tick }"),
      signal: controller.signal,
      resolvers: {},
      fallbackSubscribeResolver: () => source.promise,
    });
    controller.abort();
    const waited = sleep(20).then(() => "still opening");
    expect(
      await Promise.race([Promise.resolve(opened).then(() => "settled"), waited]),
      review("src/engine/subscribe.ts, untilAbort"),
    ).toBe("still opening");
    source.resolve();
  });

  it("return() on a subscription does not report a cleanup that failed after an abort", async () => {
    const controller = new AbortController();
    const events = await engine.subscribe({
      schema,
      document: parse("subscription { tick }"),
      signal: controller.signal,
      fallbackSubscribeResolver: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => gate<never>().promise,
          return: () => Promise.reject(new Error("the cleanup failed")),
        }),
      }),
    });
    if ("errors" in events) {
      throw new Error("the subscription did not open");
    }
    void events.next();
    controller.abort();
    await expect(
      Promise.resolve(events.return?.()),
      review("src/engine/subscribe.ts, Source"),
    ).resolves.toBeDefined();
  });

  it("a rule's error keeps nothing but its message and coordinate", () => {
    const [error] = validate(schema, parse("{ list }"), {
      rules: [
        (context) => {
          const withExtensions: (
            message: string,
            coordinate: undefined,
            extensions: object,
          ) => void = context.report;
          withExtensions("refused", undefined, { code: "REFUSED" });
          return {};
        },
      ],
    });
    expect(error?.message).toBe("refused");
    expect(error?.extensions, review("src/engine/rules.ts, prepareRules")).toBeUndefined();
  });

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
