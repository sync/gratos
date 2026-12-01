// Codegen rules for Effect-backed fields that no fixture can reach, because validation rejects
// the source first: the schema is built from SDL and the field marked as returning
// `Effect.Effect` by hand, as the extractor would mark it.
import { join } from "node:path";

import { buildASTSchema, Kind, parse, visit } from "graphql";
import type { DocumentNode } from "graphql";
import { describe, expect, it } from "vitest";

import "../src/effect/astExtensions.ts";
import { withUpstreamCodegen } from "../src/effect/codegen.ts";
import { DEFAULT_GRATS_CONFIG } from "../src/effect/config.ts";
import { codegen } from "../src/upstream/codegen/schemaCodegen.ts";
import type { Metadata } from "../src/upstream/metadata.ts";

const SEMANTIC_NON_NULL = "directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION";

/** The document with every field named `fieldName` marked as returning `Effect.Effect`. */
const markReturnsEffect = (doc: DocumentNode, fieldName: string): DocumentNode =>
  visit(doc, {
    [Kind.FIELD_DEFINITION]: (node) =>
      node.name.value === fieldName ? { ...node, returnsEffect: true } : undefined,
  });

const generate = (sdl: string, fieldName: string, resolvers: Metadata): string =>
  codegen(
    buildASTSchema(markReturnsEffect(parse(sdl), fieldName)),
    resolvers,
    { ...DEFAULT_GRATS_CONFIG, strictSemanticNullability: true },
    join(import.meta.dirname, "schema.ts"),
  );

describe("Effect-backed field codegen", () => {
  it("keeps assertNonNull on a subscription's per-event resolve, even for an Effect source", () => {
    const ts = generate(
      `${SEMANTIC_NON_NULL}\ntype Query { ok: String }\ntype Subscription { names: String @semanticNonNull }`,
      "names",
      {
        types: {
          Query: { ok: { resolver: { kind: "property", name: null } } },
          Subscription: {
            names: {
              resolver: { kind: "function", path: "./names", exportName: "names", arguments: [] },
            },
          },
        },
      },
    );
    expect(ts).toContain("return assertNonNull(payload);");
    expect(ts).not.toContain("gratos");
  });
});

/** The `name` argument of every @tag in a namespace's directive lists, in print order. */
const tagsIn = (ts: string, namespace: string): Array<string> =>
  [
    ...ts.matchAll(
      new RegExp(
        `\\b${namespace}: \\{\\s*directives: \\[\\{\\s*name: "tag",\\s*args: \\{\\s*name: "(\\w+)"`,
        "g",
      ),
    ),
  ].map((match) => match[1] ?? "");

describe("directive annotations in extensions", () => {
  // A directive on a type, a field, an argument and an enum value (docs/plan.html, "Gratos
  // names", N2): each element's `extensions` holds them under `gratos`, upstream's `grats` only
  // with the directivesNamespace delta off.
  const sdl = `
    directive @tag(name: String) on OBJECT | FIELD_DEFINITION | ARGUMENT_DEFINITION | ENUM_VALUE
    type Query @tag(name: "type") {
      greet(who: String @tag(name: "argument")): String @tag(name: "field")
      mood: Mood
    }
    enum Mood { HAPPY @tag(name: "value") SAD }`;
  const resolvers: Metadata = {
    types: {
      Query: {
        greet: { resolver: { kind: "property", name: null } },
        mood: { resolver: { kind: "property", name: null } },
      },
    },
  };
  const tsOf = () =>
    codegen(
      buildASTSchema(parse(sdl)),
      resolvers,
      DEFAULT_GRATS_CONFIG,
      join(import.meta.dirname, "schema.ts"),
    );
  it("are under extensions.gratos.directives on every element", () => {
    const ts = tsOf();
    expect(tagsIn(ts, "gratos").toSorted()).toEqual(["argument", "field", "type", "value"]);
    expect(ts).not.toMatch(/\bgrats: \{/);
  });

  it("are under upstream's extensions.grats.directives with the delta off", () => {
    const ts = withUpstreamCodegen(tsOf);
    expect(tagsIn(ts, "grats").toSorted()).toEqual(["argument", "field", "type", "value"]);
    expect(ts).not.toMatch(/\bgratos: \{/);
  });
});
