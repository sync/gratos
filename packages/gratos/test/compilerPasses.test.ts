import { Kind, parse, print, visit } from "graphql";
import type { DocumentNode } from "graphql";
import { describe, expect, it } from "vitest";

import { createSourceFile, ScriptTarget } from "#typescript";

import { subscriptionFieldNotAsyncIterable } from "../src/compiler/Errors.ts";
import {
  effectOnSubscription,
  effectWithResolverMap,
  infoWithResolverMap,
  streamOutsideSubscription,
  streamWithResolverMap,
} from "../src/compiler/fieldErrors.ts";
import { DEFAULT_GRATS_CONFIG } from "../src/compiler/config/config.ts";
import { printGratsSDL } from "../src/compiler/printSchema.ts";
import { mergeDefinitions } from "../src/compiler/transforms/mergeDefinitions.ts";
import { validateFields } from "../src/compiler/validations/validateFields.ts";

describe("mergeDefinitions", () => {
  it("retains duplicates, field order, and the last extension location for each implicit root", () => {
    const doc = parse(`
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
        parse(`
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
    ["extend scalar Date @tag", "Unexpected ScalarTypeExtension"],
    ["extend enum Color { BLUE }", "Unexpected EnumTypeExtension"],
    ["extend schema { query: Root }", "Unexpected SchemaExtension"],
    ["extend type T @tag", "Unexpected directives or interfaces on Extension"],
    ["extend interface I implements J", "Unexpected directives or interfaces on Extension"],
  ])("rejects %s", (sdl, message) => {
    expect(() => mergeDefinitions(parse(sdl))).toThrow(message);
  });
});

const messages = (doc: DocumentNode) => {
  const result = validateFields(doc, { EXPERIMENTAL__emitResolverMap: true });
  if (result.kind !== "ERROR") {
    throw new Error("Expected field diagnostics");
  }
  return result.err.map((error) => error.messageText);
};

describe("validateFields", () => {
  it("prioritizes stream errors across the document and deduplicates shared interface nodes", () => {
    const doc = visit(
      parse(`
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

  it("reports info then Effect once per shared node, then Stream, before source errors", () => {
    const source = createSourceFile("info.ts", "info", ScriptTarget.Latest);
    const info = { getStart: () => 0, getEnd: () => 4, getSourceFile: () => source };
    const doc = visit(
      parse(`
      type Subscription { invalid: String }
      interface I { effect: ID }
      extend type Subscription { events: [String]! }
    `),
      {
        ListType: (node) => ({ ...node, isEffectStream: true, isAsyncIterable: true }),
        FieldDefinition: (node) =>
          node.name.value === "effect"
            ? {
                ...node,
                returnsEffect: true,
                resolver: {
                  kind: "method",
                  node: info,
                  name: null,
                  arguments: [{ kind: "information", node: info }],
                },
              }
            : undefined,
      },
    );
    expect(messages({ ...doc, definitions: [...doc.definitions, doc.definitions[1]] })).toEqual([
      infoWithResolverMap(),
      effectWithResolverMap(),
      streamWithResolverMap(),
    ]);
  });

  it("reports every invalid subscription occurrence", () => {
    const doc = parse("type Subscription { invalid: String }");
    expect(messages({ ...doc, definitions: [...doc.definitions, ...doc.definitions] })).toEqual([
      subscriptionFieldNotAsyncIterable(),
      subscriptionFieldNotAsyncIterable(),
    ]);
  });

  it("unwraps events without changing cached fields and keeps only doubly non-null events required", () => {
    const doc = visit(parse("extend type Subscription { a: [ID] b: [ID!] c: [ID]! d: [ID!]! }"), {
      ListType: (node) => ({ ...node, isAsyncIterable: true }),
    });
    const before = print(doc);
    const result = validateFields(doc, { EXPERIMENTAL__emitResolverMap: false });
    if (result.kind !== "OK") {
      throw new Error("Expected valid subscriptions");
    }
    expect(print(result.value)).toBe(
      print(parse("extend type Subscription { a: ID b: ID c: ID d: ID! }")),
    );
    expect(print(doc)).toBe(before);
  });
});

it("omits built-in scalar definitions while preserving custom scalars and references", () => {
  const custom = "scalar Time\ntype Query { now: Time id: ID }";
  const doc = parse("scalar ID scalar Float scalar Int scalar Boolean scalar String " + custom);
  expect(printGratsSDL(doc, { ...DEFAULT_GRATS_CONFIG, schemaHeader: null })).toBe(
    print(parse(custom)) + "\n",
  );
});
