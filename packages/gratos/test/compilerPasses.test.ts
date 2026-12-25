import { parse, visit as graphqlJsVisit } from "graphql";
import { describe, expect, it } from "vitest";

import { subscriptionFieldNotAsyncIterable } from "../src/compiler/Errors.ts";
import { effectOnSubscription, streamOutsideSubscription } from "../src/compiler/fieldErrors.ts";
import { DEFAULT_GRATS_CONFIG } from "../src/compiler/config/config.ts";
import { printGratsSDL } from "../src/compiler/printSchema.ts";
import { mergeDefinitions } from "../src/compiler/transforms/mergeDefinitions.ts";
import { validateFields } from "../src/compiler/validations/validateFields.ts";
import { Kind } from "../src/graphql/ast.ts";
import type { DocumentNode } from "../src/graphql/ast.ts";
import { print } from "../src/graphql/print.ts";
import { visit } from "../src/graphql/visit.ts";
import { generateSchema } from "./comparison/generateSchema.ts";
import { parseSdl } from "./support/parseSdl.ts";

const enter = (kinds: Array<string>) => (node: { readonly kind: string }) => {
  kinds.push(node.kind + ("value" in node ? String(node.value) : ""));
};

describe("visit", () => {
  it("visits what is beneath a node in graphql-js' order", () => {
    for (let seed = 0; seed < 200; seed++) {
      const doc = parseSdl(generateSchema(seed));
      const expected: Array<string> = [];
      graphqlJsVisit(parse(print(doc), { noLocation: true }), {
        enter: (node, key) => (key === "description" ? undefined : enter(expected)(node)),
      });
      const found: Array<string> = [];
      visit(doc, Object.fromEntries(Object.values(Kind).map((kind) => [kind, enter(found)])));
      expect(found, `seed ${seed}`).toEqual(expected);
    }
  });
});

describe("mergeDefinitions", () => {
  it("retains duplicates, field order, and the last extension location for each implicit root", () => {
    const doc = parseSdl(`
      extend type Query { a: ID }
      extend type Mutation { b: ID }
      extend interface Node { c: ID }
      type Mutation { d: ID }
      interface Node
      extend type Subscription { e: ID }
      extend type Query { f: ID }
      type Mutation
    `);
    const before = print(doc);
    const result = mergeDefinitions(doc);
    expect(print(result)).toBe(
      print(
        parseSdl(`
      type Mutation { d: ID b: ID }
      interface Node { c: ID }
      type Mutation { b: ID }
      type Query { a: ID f: ID }
      type Subscription { e: ID }
    `),
      ),
    );
    const last = doc.definitions[6];
    if (last.kind !== Kind.OBJECT_TYPE_EXTENSION) {
      throw new Error("Expected Query extension");
    }
    expect(result.definitions[3].loc).toBe(last.name.loc);
    expect(result.definitions[3]).toMatchObject({ name: { tsIdentifier: -1, loc: last.name.loc } });
    expect(print(doc)).toBe(before);
  });

  it.each([
    ["extend type T @tag", "Unexpected directives or interfaces on Extension"],
    ["extend interface I implements J", "Unexpected directives or interfaces on Extension"],
  ])("rejects %s", (sdl, message) => {
    expect(() => mergeDefinitions(parseSdl(sdl))).toThrow(message);
  });
});

const messages = (doc: DocumentNode) => {
  const result = validateFields(doc);
  if (result.kind !== "ERROR") {
    throw new Error("Expected field diagnostics");
  }
  return result.err.map((error) => error.messageText);
};

describe("validateFields", () => {
  it("prioritizes stream errors across the document and deduplicates shared interface nodes", () => {
    const doc = visit(
      parseSdl(`
      type Subscription { invalid: String }
      type Query { effect: ID }
      interface I { stream: [String] }
      extend type Subscription { effect: ID }
      type T { id: ID }
    `),
      {
        ListType: (node) => ({ ...node, isEffectStream: true }),
        FieldDefinition: (node) =>
          node.name.value === "effect" ? { ...node, returnsEffect: true } : undefined,
      },
    );
    const shared = doc.definitions[2];
    const type = doc.definitions[4];
    if (
      shared.kind !== Kind.INTERFACE_TYPE_DEFINITION ||
      type.kind !== Kind.OBJECT_TYPE_DEFINITION
    ) {
      throw new Error("Expected an interface and an object");
    }
    expect(
      messages({ ...doc, definitions: [...doc.definitions, { ...type, fields: shared.fields }] }),
    ).toEqual([streamOutsideSubscription(), effectOnSubscription()]);
  });

  it("reports every invalid subscription occurrence", () => {
    const doc = parseSdl("type Subscription { invalid: String }");
    expect(messages({ ...doc, definitions: [...doc.definitions, ...doc.definitions] })).toEqual([
      subscriptionFieldNotAsyncIterable(),
      subscriptionFieldNotAsyncIterable(),
    ]);
  });

  it("unwraps events without changing cached fields and keeps only doubly non-null events required", () => {
    const doc = visit(
      parseSdl("extend type Subscription { a: [ID] b: [ID!] c: [ID]! d: [ID!]! }"),
      {
        ListType: (node) => ({ ...node, isAsyncIterable: true }),
      },
    );
    const before = print(doc);
    const result = validateFields(doc);
    if (result.kind !== "OK") {
      throw new Error("Expected valid subscriptions");
    }
    expect(print(result.value)).toBe(
      print(parseSdl("extend type Subscription { a: ID b: ID c: ID d: ID! }")),
    );
    expect(print(doc)).toBe(before);
  });
});

it("omits built-in scalar definitions while preserving custom scalars and references", () => {
  const custom = "scalar Time\ntype Query { now: Time id: ID }";
  const doc = parseSdl("scalar ID scalar Float scalar Int scalar Boolean scalar String " + custom);
  expect(printGratsSDL(doc, { ...DEFAULT_GRATS_CONFIG, schemaHeader: null })).toBe(
    print(parseSdl(custom)) + "\n",
  );
});
