// What the compiler says of a schema, against what graphql-js says: the same schemas are invalid,
// with the same messages, at the same places. `GRATOS_COMPARE=<count>` compares more generated
// schemas, and `GRATOS_COMPARE_FROM=<seed>` others.
import { parse, print as graphqlJsPrint } from "graphql";
import { describe, expect, it } from "vitest";

import { validateSpec } from "../../src/compiler/validations/validateSpec.ts";
import { print } from "../../src/graphql/print.ts";
import { parseSdl } from "../support/parseSdl.ts";
import { generateSchema } from "./generateSchema.ts";
import { graphqlJsFindings } from "./graphqlJs.ts";
import type { Finding } from "./graphqlJs.ts";

const COUNT = Number(process.env["GRATOS_COMPARE"] ?? 1500);
const FROM = Number(process.env["GRATOS_COMPARE_FROM"] ?? 0);

const findingsOf = (sdl: string): ReadonlyArray<Finding> => {
  const result = validateSpec(parseSdl(sdl));
  return result.kind === "OK"
    ? []
    : result.err.map(({ messageText, start, relatedInformation = [] }) => ({
        message: String(messageText),
        at: [
          start,
          ...relatedInformation
            .filter((related) => related.messageText === "Related location")
            .map((related) => related.start),
        ].filter((position) => position !== undefined),
      }));
};

const sorted = (findings: ReadonlyArray<Finding>): ReadonlyArray<string> =>
  [...new Set(findings.map((finding) => JSON.stringify(finding)))].sort();

describe("each rule", () => {
  it.each([
    ["a type twice", "type T { a: ID } type T { b: ID }"],
    ["a type three times", "scalar T enum T { A } union T = Q type Q { a: ID }"],
    ["a directive twice", "directive @d on OBJECT directive @d on OBJECT"],
    ["a field twice", "type T { a: ID a: Int }"],
    ["an input field twice", "input I { a: ID a: Int }"],
    ["an enum value twice", "enum E { A A }"],
    ["an argument twice", "type T { a(x: ID, y: ID, x: Int): ID }"],
    ["a directive's argument twice", "directive @d(x: ID, x: Int) on OBJECT"],
    ["an unknown directive", "type T { a(x: ID @nope): ID @nope }"],
    ["a misplaced directive", "directive @d on OBJECT type T { a(x: ID @d): ID @d }"],
    ["a repeated directive", "directive @d on OBJECT type T @d @d @d { a: ID }"],
    ["an unknown directive argument", "directive @d(x: ID) on OBJECT type T @d(y: 1) { a: ID }"],
    ["a missing directive argument", "directive @d(x: ID!) on OBJECT type T @d { a: ID }"],
    ["a directive argument twice", "directive @d(x: ID) on OBJECT type T @d(x: 1, x: 2) { a: ID }"],
    ["a built-in directive's arguments", "scalar S @specifiedBy(link: 1) type T { a: S }"],
    [
      "the arguments of @skip and @include",
      "type T @skip(if: 1) { a: ID @include b: ID @skip(x: 1) }",
    ],
    ["an argument of an unknown directive twice", "type T @nope(x: 1, x: 2, x: 3) { a: ID }"],
    [
      "an argument of a directive that has none",
      "directive @constructor on OBJECT type T @constructor(x: 3) { a: ID }",
    ],
    [
      "an argument of a redefined built-in directive",
      'directive @deprecated on OBJECT type T @deprecated(reason: "") { a: ID }',
    ],
    [
      "a field twice in the value of a custom scalar",
      "scalar J type T { a(x: J = [{ a: 1, a: { b: 1, b: 2 }, a: 3 }]): ID } input I { a: J = { a: 1, a: 1 } }",
    ],
    [
      "a field twice where another value is expected",
      "directive @d(x: ID) on OBJECT type T @d(x: { a: 1, a: 2 }) { a(x: Int = { a: 1, a: 2 }): ID }",
    ],
    ["a reserved type", "type __T { a: ID }"],
    ["a reserved directive", "directive @__d on OBJECT"],
    ["reserved members", "type T { __a(__x: ID): ID } input I { __a: ID } enum E { __A }"],
    ["an input object as a field's type", "input I { a: ID } type T { a: [I!]! }"],
    ["an object as an argument's type", "type T { a(x: [T!]!): ID }"],
    ["an object as an input field's type", "type T { a: ID } input I { a: T }"],
    ["a required, deprecated argument", "type T { a(x: ID! @deprecated): ID }"],
    ["a required, deprecated input field", "input I { a: ID! @deprecated }"],
    ["an empty union", "union U"],
    ["a union of a union", "type T { a: ID } union U = T | V union V = T | ID"],
    ["a union member twice", "type T { a: ID } type S { a: ID } union U = T | S | T"],
    ["an empty enum", "enum E"],
    ["an empty input object", "input I"],
    ["an interface twice", "interface I { a: ID } type T implements I & I { a: ID }"],
    ["an implemented object", "type S { a: ID } type T implements S { a: ID }"],
    ["an interface of itself", "interface I implements I { a: ID }"],
    [
      "a missing interface of an interface",
      "interface J { a: ID } interface I implements J { a: ID } type T implements I { a: ID }",
    ],
    [
      "interfaces of each other",
      "interface J implements I { a: ID } interface I implements J { a: ID }",
    ],
    ["a missing field", "interface I { a: ID b: ID } type T implements I { a: ID }"],
    ["a field of another type", "interface I { a: ID } type T implements I { a: [ID] }"],
    ["a nullable field", "interface I { a: ID! } type T implements I { a: ID }"],
    [
      "a field of a union it is not in",
      "type S { a: ID } type R { a: ID } union U = R interface I { a: U } type T implements I { a: S }",
    ],
    ["a missing argument", "interface I { a(x: ID): ID } type T implements I { a: ID }"],
    [
      "an argument of another type",
      "interface I { a(x: ID): ID } type T implements I { a(x: ID!): ID }",
    ],
    ["a required, extra argument", "interface I { a: ID } type T implements I { a(x: ID!): ID }"],
    ["a deprecated field", "interface I { a: ID } type T implements I { a: ID @deprecated }"],
    ["a required OneOf field", "input I @oneOf { a: ID! }"],
    ["a OneOf field's default", "input I @oneOf { a: ID = 1 }"],
    ["a cycle of required fields", "input I { a: J! } input J { b: K! } input K { c: I! }"],
    ["a Query that is not an object", "input Query { a: ID }"],
    ["a Mutation that is not an object", "scalar Mutation"],
  ])("finds %s", (_, sdl) => {
    const found = findingsOf(sdl);
    expect(found.length).toBeGreaterThan(0);
    expect(sorted(found)).toEqual(sorted(graphqlJsFindings(sdl)));
  });

  it.each([
    ["Int", "1.5"],
    ["Int", "2147483648"],
    ["Int", '"1"'],
    ["Float", '"1"'],
    ["String", "1"],
    ["Boolean", "1"],
    ["ID", "1.5"],
    ["ID!", "null"],
    ["[ID!]", "[1, null, true]"],
    ["[[Int]]", '[[1], 2, ["3"]]'],
    ["E", "B"],
    ["E", '"A"'],
    ["I", "3"],
    ["I", "{}"],
    ["I", '{a: 1, list: [{a: "x"}]}'],
    ["I", "{a: 1, nope: 2}"],
    ["I", "{a: 1, a: 2}"],
    ["O", "{}"],
    ["O", "{a: 1, b: 2}"],
    ["O", "{a: null}"],
    ["O", "{nope: 1}"],
    ["O", "{a: 1, nope: 2}"],
    ["O", "{a: 1, b: 2, nope: 3}"],
  ])("finds that %s does not accept %s, as a default and in a directive", (type, value) => {
    const types = `enum E { A } input I { a: Int! list: [I!] } input O @oneOf { a: ID b: ID }`;
    for (const sdl of [
      `${types} type T { a(x: ${type} = ${value}): ID }`,
      `${types} input P { a: ${type} = ${value} }`,
      `${types} directive @d(x: ${type}) on OBJECT type T @d(x: ${value}) { a: ID }`,
    ]) {
      const found = findingsOf(sdl);
      expect(found.length).toBeGreaterThan(0);
      expect(sorted(found)).toEqual(sorted(graphqlJsFindings(sdl)));
    }
  });

  it("finds what graphql-js does not", () => {
    expect(findingsOf("type Query { a: ID } type String { a: ID }")).toEqual([
      {
        message:
          'Type "String" cannot be defined, because GraphQL already has a type of that name.',
        at: [21],
      },
    ]);
    expect(findingsOf("directive @d(x: I) on INPUT_FIELD_DEFINITION input I { a: ID @d }")).toEqual(
      [
        {
          message:
            'Directive "@d" cannot be applied within its own definition, or within the types of its arguments.',
          at: [0],
        },
      ],
    );
    // Not a number that a Float holds.
    expect(findingsOf("type T { a(x: Float = 1e400): ID }")).toEqual([
      { message: "This number is too large.", at: [22] },
    ]);
    expect(findingsOf(`type T { a(x: ID = ${"9".repeat(309)}): ID }`)).toEqual([
      { message: "This number is too large.", at: [19] },
    ]);
    // The engine reads a value of at most 256 levels.
    const nested = `${"[".repeat(257)}1${"]".repeat(257)}`;
    expect(findingsOf(`scalar J type T { a(x: J = ${nested}): ID }`)).toEqual([
      { message: expect.stringMatching(/^Syntax Error: .*nesting limit/), at: [] },
    ]);
  });

  it("allows a schema without a Query type, or without any type", () => {
    expect(findingsOf("type T { a: ID }")).toEqual([]);
    expect(validateSpec({ kind: "Document", definitions: [] }).kind).toBe("OK");
  });
});

// What differs on purpose. Both report each of these schemas.
const DIRECTIVE_CYCLE = /^Directive ".*" cannot be applied within its own definition/;
// gqqql names the fields and types that lead to a cycle, and graphql-js each way around one.
const INPUT_CYCLE =
  /^Invalid circular reference\. The default value|cannot be provided a finite value/;

const withoutCycles = (findings: ReadonlyArray<Finding>): ReadonlyArray<Finding> =>
  findings.filter(({ message }) => !DIRECTIVE_CYCLE.test(message) && !INPUT_CYCLE.test(message));
const has = (findings: ReadonlyArray<Finding>, pattern: RegExp): boolean =>
  findings.some(({ message }) => pattern.test(message));

it(`agrees with graphql-js on ${COUNT} generated schemas, and prints them the same`, () => {
  let valid = 0;
  let same = 0;
  for (let seed = FROM; seed < FROM + COUNT; seed++) {
    const sdl = generateSchema(seed);
    expect(print(parseSdl(sdl)), `seed ${seed}`).toBe(graphqlJsPrint(parse(sdl)));

    const found = findingsOf(sdl);
    let expected: ReadonlyArray<Finding>;
    try {
      expected = graphqlJsFindings(sdl);
    } catch {
      // Building its schema evaluates some values before it checks them.
      expect(found.length, `seed ${seed}`).toBeGreaterThan(0);
      continue;
    }
    expect(sorted(withoutCycles(found)), `seed ${seed}`).toEqual(sorted(withoutCycles(expected)));
    if (has(expected, INPUT_CYCLE)) {
      expect(has(found, INPUT_CYCLE), `seed ${seed}`).toBe(true);
    }
    expect(
      found.some(({ message }) => !DIRECTIVE_CYCLE.test(message)),
      `seed ${seed}`,
    ).toBe(expected.length > 0);
    same++;
    if (found.length === 0) {
      valid++;
    }
  }
  // The generator still makes both kinds of schemas.
  expect(same).toBeGreaterThan(COUNT * 0.9);
  expect(valid).toBeGreaterThan(COUNT * 0.1);
});
