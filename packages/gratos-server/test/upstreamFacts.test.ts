// Upstream facts (docs/plan.html F3): the raw graphql-js behaviour behind each workaround in the
// core, beside the late subscription source (test/subscriptions.test.ts). Each test fails when
// graphql-js changes the behaviour, and its message names the workaround to review then. Run them
// after every upgrade (AGENTS.md, "Upgrading a pinned dependency").
import { execute, GraphQLInt, GraphQLObjectType, GraphQLSchema, parse, subscribe } from "graphql";
import { describe, expect, it } from "vitest";

import { buildEngineSchema } from "../src/engine/schema.ts";
import { withIncrementalDirectives } from "../src/plugins/incremental.ts";
import { basicSchema } from "./support/schema.ts";

const review = (workaround: string) =>
  `An upstream fact changed: review the workaround in ${workaround}`;

/** A Subscription.tick whose source records how often it is iterated. */
const tickSchema = (seen: { iterators: number }) => {
  const source: AsyncIterable<number> = {
    [Symbol.asyncIterator]: (): AsyncIterator<number> => {
      seen.iterators += 1;
      return {
        next: async () => ({ done: false, value: 1 }),
        return: async () => ({ done: true, value: undefined }),
      };
    },
  };
  return new GraphQLSchema({
    query: new GraphQLObjectType({ name: "Query", fields: { a: { type: GraphQLInt } } }),
    subscription: new GraphQLObjectType({
      name: "Subscription",
      fields: {
        tick: {
          type: GraphQLInt,
          subscribe: () => source,
          resolve: (event: unknown) => event,
        },
      },
    }),
  });
};

describe("upstream facts", () => {
  it("graphql's execute() throws on a schema that declares @defer (workaround: the core runs a query on such a schema through graphql's incremental functions)", () => {
    const schema = buildEngineSchema(
      withIncrementalDirectives(basicSchema({ Query: { count: () => 1 } })),
    );
    expect(
      () => execute({ schema, document: parse("{ count }") }),
      review("src/core/server.ts, executeOperation"),
    ).toThrow(/unexpectedly contains experimental directives \(@defer or @stream\)/);
  });

  it("graphql's subscribe() asks a plain AsyncIterable for two iterators (workaround: the core's own subscription pipeline)", async () => {
    const seen = { iterators: 0 };
    const result = await subscribe({
      schema: tickSchema(seen),
      document: parse("subscription { tick }"),
    });
    if (!(Symbol.asyncIterator in result)) {
      throw new Error(`subscribe() gave no stream: ${JSON.stringify(result)}`);
    }
    expect(await result.next()).toEqual({ done: false, value: { data: { tick: 1 } } });
    await result.return();
    expect(seen.iterators, review("src/core/subscribe.ts, responseStream")).toBe(2);
  });
});
