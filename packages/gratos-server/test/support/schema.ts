// Test schemas: a GratosSchema, the shape Gratos generates, whose fields a test can change until it
// creates its server.

import type { GratosResolver, GratosSchema } from "../../src/index.ts";

export type Resolvers = Readonly<Record<string, Readonly<Record<string, GratosResolver>>>>;

/** A field's functions, which a test can set. */
export interface TestField {
  resolve?: GratosResolver;
  subscribe?: GratosResolver;
}

export interface TestSchema extends GratosSchema {
  readonly fields: Record<string, TestField>;
}

/** The schema of `sdl`, with `resolvers[Type][field]`. */
export const makeSchema = (sdl: string, resolvers: Resolvers = {}): TestSchema => ({
  typeDefs: sdl,
  fields: Object.fromEntries(
    Object.entries(resolvers).flatMap(([type, fields]) =>
      Object.entries(fields).map(([field, resolve]) => [`${type}.${field}`, { resolve }]),
    ),
  ),
});

/** The functions of the field at `coordinate`, to change: none, for a plain property. */
export const fieldOf = (schema: TestSchema, coordinate: string): TestField =>
  (schema.fields[coordinate] ??= {});

/** Makes each Subscription resolver the field's source, and each of its events the field's value. */
export const asSubscriptions = (schema: TestSchema): TestSchema => {
  for (const [coordinate, field] of Object.entries(schema.fields)) {
    if (coordinate.startsWith("Subscription.") && field.resolve !== undefined) {
      schema.fields[coordinate] = {
        subscribe: field.resolve,
        resolve: (payload: unknown) => payload,
      };
    }
  }
  return schema;
};

/** A small schema for HTTP and hook tests. */
export const basicSchema = (resolvers: Resolvers = {}, sdlExtra = ""): TestSchema =>
  makeSchema(
    `
      type Query {
        hello(name: String): String
        count: Int!
        fails: String
        failsNonNull: String!
        n(value: Int!): Int
      }
      type Mutation {
        bump: Int!
      }
      ${sdlExtra}
    `,
    {
      Query: {
        hello: (_source, args: { name?: string }) => `hello ${args.name ?? "world"}`,
        count: () => 1,
        fails: () => {
          throw new Error("boom");
        },
        failsNonNull: () => {
          throw new Error("boom");
        },
        n: (_source, args: { value: number }) => args.value,
        ...resolvers["Query"],
      },
      Mutation: { bump: () => 1, ...resolvers["Mutation"] },
      ...Object.fromEntries(
        Object.entries(resolvers).filter(([name]) => name !== "Query" && name !== "Mutation"),
      ),
    },
  );
