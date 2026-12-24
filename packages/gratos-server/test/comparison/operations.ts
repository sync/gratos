// Requests written by hand, on the schema below: each validation rule, input coercion at its edges,
// names JavaScript objects already have, and the lexer (test/comparison/comparison.test.ts).
import type { GratosSchema } from "../../src/index.ts";
import { GqlError } from "../../src/index.ts";
import { makeSchema } from "../support/schema.ts";
import type { Request } from "./graphqlJs.ts";

/** What each `echo` was given, as the resolver saw it. */
export const operationsSchema = (): { schema: GratosSchema; calls: Array<string> } => {
  const calls: Array<string> = [];
  const echo = (_source: unknown, args: object): string => {
    const given = JSON.stringify(args, (_name, value: unknown) =>
      typeof value === "bigint" ? `${value}n` : value,
    );
    calls.push(given);
    return given;
  };
  const user = { __typename: "User", id: 7, name: "ada", tags: ["a", null, "b"] };
  return {
    calls,
    schema: {
      ...makeSchema(
        `
        scalar Even
        scalar Raw
        enum Color { RED GREEN }
        input Point { x: Int! y: Int = 5 next: Point even: Even color: Color }
        input Pick @oneOf { id: ID point: Point }
        directive @tag(name: String) repeatable on FIELD
        interface Node { id: ID! }
        type User implements Node { id: ID! name: String tags: [String] toString: String constructor: Int }
        type Dog implements Node { id: ID! barks: Boolean }
        union Pet = User | Dog
        type Query {
          int(v: Int): String int1(v: Int!): String float(v: Float): String string(v: String): String
          boolean(v: Boolean): String id(v: ID): String color(v: Color): String even(v: Even): String
          raw(v: Raw): String ints(v: [Int]): String ints1(v: [Int!]!): String nested(v: [[Int]]): String
          point(v: Point): String points(v: [Point!]): String pick(v: Pick): String
          default(v: Int! = 3): String nullDefault(v: Int = null): String
          constructor(valueOf: Int, toString: String): String
          node(kind: String): Node pet: Pet user: User thrown: String thrown1: String! returned: [String]
        }
        type Mutation { bump(by: Int = 1): Int fail: Int! }
        type Subscription { ticks: Int other: Int }`,
        {
          Query: {
            ...Object.fromEntries(
              [
                ..."int int1 float string boolean id color even raw ints ints1 nested".split(" "),
                ..."point points pick default nullDefault constructor".split(" "),
              ].map((name) => [name, echo]),
            ),
            node: (_source, { kind }: { kind?: string }) =>
              kind === undefined ? user : { __typename: kind, id: "d-1" },
            pet: () => ({ __typename: "Dog", id: "d-1", barks: true }),
            user: () => user,
            thrown: () => {
              throw new GqlError("thrown", { extensions: { code: "THROWN" } });
            },
            thrown1: () =>
              Promise.reject(new GqlError("thrown", { extensions: { code: "THROWN1" } })),
            returned: () => [
              "a",
              new GqlError("returned", { extensions: { code: "RETURNED" } }),
              Promise.resolve("c"),
              undefined,
            ],
          },
          User: { toString: () => "a string", constructor: () => 1 },
          Mutation: {
            bump: (_source, args: { by: number }) => {
              calls.push(`bump ${args.by}`);
              return args.by;
            },
            fail: () => {
              calls.push("fail");
              throw new GqlError("failed", { extensions: { code: "FAILED" } });
            },
          },
        },
      ),
      scalars: {
        Even: {
          parseValue: (value) => {
            if (typeof value !== "number" || value % 2 !== 0) {
              throw new GqlError("not even");
            }
            return value;
          },
        },
      },
    },
  };
};

const on = (type: string, field: string, values: ReadonlyArray<unknown>): Array<Request> =>
  values.map((v) => ({ query: `query ($v: ${type}) { ${field}(v: $v) }`, variables: { v } }));
const literals = (field: string, values: ReadonlyArray<string>): Array<Request> =>
  values.map((value) => ({ query: `{ ${field}(v: ${value}) }` }));

const VALUES = [
  0,
  -0,
  1,
  1.0,
  1.5,
  -1,
  2_147_483_647,
  2_147_483_648,
  1e21,
  2 ** 53 + 2,
  "",
  "1",
  "1.5",
  "RED",
  "red",
  "text",
  true,
  false,
  null,
  [],
  [1],
  [null],
  ["RED"],
  [[1]],
  {},
  { x: 1 },
  { x: null },
  { y: 1 },
  { x: 1, z: 1 },
  { x: 1, even: 3 },
  { x: 1, even: 4 },
  { x: 1, color: "RED" },
  { id: 1 },
  { id: null },
  { id: "a", point: { x: 1 } },
  { point: { x: 1 } },
];
const LITERALS = [
  "0",
  "-0",
  "1",
  "1.0",
  "1.5",
  "2147483647",
  "2147483648",
  "-2147483648",
  "-2147483649",
  "1e3",
  "9007199254740993",
  '""',
  '"1"',
  '"RED"',
  "RED",
  "red",
  "true",
  "null",
  "[]",
  "[1]",
  "[null]",
  "[[1], null]",
  "[RED]",
  "{}",
  "{ x: 1 }",
  "{ x: null }",
  "{ y: 1 }",
  "{ x: 1, z: 1 }",
  "{ x: 1, x: 2 }",
  "{ x: 1, even: 3 }",
  "{ x: 1, even: 4 }",
  "{ x: 1, y: null }",
  "{ x: 1, next: { x: 2 } }",
  "{ id: 1 }",
  '{ id: "a" }',
  "{ id: null }",
  '{ id: "a", point: { x: 1 } }',
  "{ point: { x: 1 } }",
];
const TYPES: Readonly<Record<string, string>> = {
  int: "Int",
  int1: "Int!",
  float: "Float",
  string: "String",
  boolean: "Boolean",
  id: "ID",
  color: "Color",
  even: "Even",
  raw: "Raw",
  ints: "[Int]",
  ints1: "[Int!]!",
  nested: "[[Int]]",
  point: "Point",
  points: "[Point!]",
  pick: "Pick",
};

export const inputs: ReadonlyArray<Request> = Object.entries(TYPES).flatMap(([field, type]) => [
  ...on(type, field, VALUES),
  { query: `query ($v: ${type}) { ${field}(v: $v) }`, variables: {} },
  ...literals(field, LITERALS),
]);

export const documents: ReadonlyArray<Request> = [
  // Variables beside defaults.
  { query: "query ($v: Int) { default(v: $v) }" },
  { query: "query ($v: Int) { default(v: $v) }", variables: { v: null } },
  { query: "query ($v: Int = 9) { default(v: $v) }" },
  { query: "query ($v: Int = null) { default(v: $v) }" },
  { query: "query ($v: Int) { int1(v: $v) }", variables: { v: 1 } },
  { query: "query ($v: Int = 2) { int1(v: $v) }" },
  { query: "query ($v: Int = 2) { int1(v: $v) }", variables: { v: null } },
  { query: 'query ($v: Int = "a") { int(v: $v) }' },
  { query: "query ($v: Int! = 2) { int1(v: $v) }", variables: { v: null } },
  { query: "{ default nullDefault int }" },
  { query: "{ default(v: null) }" },
  { query: "query ($x: Int, $e: Even) { point(v: { x: 1, y: $x, even: $e }) }" },
  { query: "query ($x: Int) { point(v: { x: $x }) }", variables: { x: 1 } },
  { query: "query ($x: Int!) { point(v: { x: $x }) }", variables: { x: 1 } },
  { query: "query ($x: Int) { ints(v: [1, $x, 3]) }" },
  { query: "query ($x: Int) { ints(v: [1, $x, 3]) }", variables: { x: 2 } },
  { query: "query ($x: Int) { ints1(v: [$x]) }", variables: { x: 2 } },
  { query: "query ($x: ID) { pick(v: { id: $x }) }", variables: { x: "a" } },
  { query: "query ($x: ID!) { pick(v: { id: $x }) }", variables: { x: "a" } },
  { query: "query ($x: Int) { raw(v: { a: $x, b: [$x] }) }", variables: { x: 2 } },
  { query: "query ($x: Int) { raw(v: { a: $x, b: [$x] }) }" },
  { query: "query ($x: Int) { even(v: $x) }", variables: { x: 2 } },
  { query: "{ int }", variables: { unknown: 1 } },
  { query: "query ($v: Unknown) { int(v: $v) }" },
  { query: "query ($v: User) { int(v: $v) }" },
  { query: "query ($v: Int, $v: Int) { int(v: $v) }" },
  { query: "query ($v: Int) { int }" },
  { query: "{ int(v: $v) }" },
  { query: "query ($v: String) { int(v: $v) }" },
  { query: "query ($v: [Int]) { ints1(v: $v) }" },
  { query: "query ($v: Int) @tag { int(v: $v) }" },
  { query: "query A($v: Int) { ...F } fragment F on Query { int(v: $v) }", variables: { v: 1 } },
  { query: "query A { ...F } fragment F on Query { int(v: $v) }" },
  // Selections.
  { query: "{ user }" },
  { query: "{ user { } }" },
  { query: "{ int { a } }" },
  { query: "{ user { nope } }" },
  { query: "{ user { id(a: 1) } }" },
  { query: "{ int(v: 1, v: 2) }" },
  { query: "{ int1 }" },
  { query: "{ node { id name } }" },
  { query: "{ node { id ... on User { name } } }" },
  { query: '{ node(kind: "Nope") { id } }' },
  { query: '{ node(kind: "Query") { id } }' },
  { query: '{ node(kind: "Color") { id } }' },
  { query: '{ node(kind: "Dog") { id __typename ... on Dog { barks } } }' },
  { query: "{ pet { id } }" },
  { query: "{ pet { __typename ... on Node { id } } }" },
  { query: "{ pet { ... on Query { int } } }" },
  { query: "{ user { ... on Dog { id } } }" },
  { query: "{ user { ... on Pet { __typename } ... on Node { id } } }" },
  { query: "{ user { ... on Color { a } } }" },
  { query: "{ user { ... { id } ... @include(if: true) { name } } }" },
  // Conflicts.
  { query: "{ int(v: 1) int(v: 2) }" },
  { query: "{ int(v: 1) int(v: 1) }" },
  { query: "{ a: int a: float }" },
  { query: "{ user { a: id } user { a: name } }" },
  { query: "{ pet { ... on User { a: name } ... on Dog { a: barks } } }" },
  { query: "{ pet { ... on User { a: id } ... on Dog { a: id } } }" },
  { query: "{ point(v: { x: 1, y: 2 }) point(v: { y: 2, x: 1 }) }" },
  { query: "{ user { tags } user { name } }" },
  { query: "{ ...A ...B } fragment A on Query { x: int } fragment B on Query { x: float }" },
  // Fragments.
  { query: "{ ...F }" },
  { query: "{ int } fragment F on Query { int }" },
  { query: "{ ...F } fragment F on Query { ...F }" },
  { query: "{ ...F } fragment F on Query { ...G } fragment G on Query { ...F }" },
  { query: "{ ...F } fragment F on Query { int } fragment F on Query { int }" },
  { query: "{ ...F } fragment F on Color { a }" },
  { query: "{ ...F } fragment F on Nope { a }" },
  { query: "{ ...F } fragment F on User { id }" },
  { query: "{ ...F } fragment F($a: Int) on Query { int(v: $a) }" },
  { query: "{ ...on }" },
  { query: "{ int } fragment on on Query { int }" },
  // Directives.
  { query: "{ int @skip(if: true) }" },
  { query: "{ int @skip(if: false) @include(if: true) float @skip(if: true) @include(if: true) }" },
  { query: "{ int @skip }" },
  { query: "{ int @skip(if: 1) }" },
  { query: "{ int @skip(if: null) }" },
  { query: "{ int @skip(if: true) @skip(if: true) }" },
  { query: '{ int @tag(name: "a") @tag(name: "b") }' },
  { query: "{ int @tag(nope: 1) }" },
  { query: "{ int @nope }" },
  { query: "{ int @deprecated }" },
  { query: "query @skip(if: true) { int }" },
  { query: "{ int @defer }" },
  { query: "query ($a: Boolean) { int @skip(if: $a) }", variables: { a: true } },
  { query: "query ($a: Boolean = true) { int @skip(if: $a) float }" },
  { query: "query ($a: Boolean = true) { int @skip(if: $a) float }", variables: { a: null } },
  {
    query: "query ($a: Boolean!) { user @include(if: $a) { id } user { name } }",
    variables: { a: false },
  },
  // Operations and documents.
  { query: "query A { int } query B { int }" },
  { query: "query A { int } query A { int }" },
  { query: "{ int } { int }" },
  { query: "{ int } query A { int }" },
  { query: "fragment F on Query { int }" },
  { query: "type A { a: Int }" },
  { query: "{ int } type A { a: Int }" },
  { query: "" },
  { query: "  # nothing\n" },
  { query: "{" },
  { query: "{ int } }" },
  { query: "mutation { bump a: bump(by: 2) fail b: bump(by: 3) }" },
  { query: "mutation { bump a: bump(by: 2) }" },
  { query: "mutation { nope }" },
  // Introspection.
  { query: "{ __typename t: __typename user { __typename } }" },
  {
    query:
      '{ __type(name: "User") { name kind fields { name type { kind name ofType { name } } } } }',
  },
  { query: '{ __type(name: "Nope") { name } }' },
  { query: "{ __type { name } }" },
  { query: "{ __schema { queryType { name } mutationType { name } subscriptionType { name } } }" },
  { query: '{ __type(name: "Point") { inputFields { name defaultValue } isOneOf } }' },
  { query: "{ user { __schema { queryType { name } } } }" },
  { query: "{ __schema }" },
  { query: "mutation { __schema { queryType { name } } }" },
  // Names JavaScript has.
  { query: "{ constructor }" },
  { query: '{ constructor(valueOf: 1, toString: "a") }' },
  { query: "{ __proto__: int toString: int constructor: int hasOwnProperty: int }" },
  { query: "{ user { toString constructor } }" },
  { query: "{ user { hasOwnProperty } }" },
  { query: "{ __proto__ }" },
  { query: "query ($__proto__: Int) { int(v: $__proto__) }" },
  { query: "query ($constructor: Int) { int(v: $constructor) }" },
  { query: "query ($toString: Int = 4) { int(v: $toString) }" },
  { query: "{ raw(v: { __proto__: 1, constructor: 2 }) }" },
  { query: "{ ...constructor }" },
  { query: "{ ...toString } fragment toString on Query { int }" },
  { query: "{ int @constructor }" },
  { query: '{ __type(name: "constructor") { name } }' },
  // Errors in results.
  { query: "{ thrown int }" },
  { query: "{ thrown1 int }" },
  { query: "{ returned }" },
  { query: "{ user { id tags } a: thrown }" },
  // The lexer.
  { query: "\u{FEFF}{ int }" },
  { query: "{ int, , float }" },
  { query: "{ int \r\n float # comment\n string }" },
  ...literals("string", [
    String.raw`"\u00e9 \n \t \" \\ \/"`,
    String.raw`"\u{1F600}"`,
    String.raw`"\uD83D\uDE00"`,
    String.raw`"\uD83D"`,
    String.raw`"\uDE00\uD83D"`,
    String.raw`"\u{D83D}"`,
    String.raw`"\u{110000}"`,
    String.raw`"\x41"`,
    '"😀 é"',
    '"unterminated',
    '"a\nb"',
    '"\u0000"',
    '"tab\there"',
    String.raw`"""block "quoted" \""" end"""`,
    '"""\n    a\n      b\n\n    c\n  """',
    '"""\r\n  a\r\n  b"""',
    '""""""',
    '"""unterminated""',
    "'single'",
  ]),
  ...literals("float", ["01", "1.", ".5", "1.e3", "1E5", "1e", "-", "--1", "0x10", "1_000", "1a"]),
  { query: "{ é }" },
  { query: "{ a.b }" },
  { query: "{ a: }" },
  { query: "{ ... }" },
  { query: "{ .. on Query { int } }" },
  { query: "query ($v: [Int) { int }" },
  { query: "query ($v: Int!!) { int }" },
  { query: '"""a description""" query A { int }' },
  { query: '"a description" fragment F on Query { int } query { ...F }' },
  { query: 'query ("a description" $v: Int) { int(v: $v) }' },
  { query: "query A($v: Int = $w, $w: Int) { int(v: $v) int(v: $w) }" },
  { query: "{ int(v: 1)(v: 2) }" },
];
