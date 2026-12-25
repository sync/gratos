// The GraphQL syntax that a docblock may hold, read by src/graphql/engine.ts: against graphql-js,
// which read it before.
import { DirectiveLocation, Kind, parse, visit } from "graphql";
import { describe, expect, it } from "vitest";

import { uniqueId } from "../src/compiler/utils/helpers.ts";
import { Kind as OurKind } from "../src/graphql/ast.ts";
import type { ConstDirectiveNode } from "../src/graphql/ast.ts";
import {
  GraphQLSyntaxError,
  parseDirective,
  parseDirectiveDefinition,
} from "../src/graphql/engine.ts";
import { print } from "../src/graphql/print.ts";
import { generateSchema } from "./comparison/generateSchema.ts";
import { parseSdl } from "./support/parseSdl.ts";

const loc = { start: 3, end: 9, source: { name: "app.ts", body: "/** tag */" } };
const options = { loc, identifier: uniqueId };

/** The directive as the schema's SDL shows it. */
const printed = (directive: ConstDirectiveNode): string =>
  print({
    kind: OurKind.DOCUMENT,
    definitions: [
      {
        kind: OurKind.SCALAR_TYPE_DEFINITION,
        name: { kind: OurKind.NAME, value: "S", tsIdentifier: -1 },
        directives: [directive],
        exported: null,
      },
    ],
  }).trim();

describe("parseDirective", () => {
  it("reads the directives of generated schemas as graphql-js does", () => {
    let count = 0;
    for (let seed = 0; seed < 200; seed++) {
      const sdl = generateSchema(seed);
      visit(parse(sdl), {
        [Kind.DIRECTIVE]: ({ loc: range }) => {
          const text = sdl.slice(range?.start, range?.end);
          const [scalar] = parseSdl(`scalar S ${text}`).definitions;
          const expected = scalar.directives?.[0];
          if (expected === undefined) {
            throw new Error("Expected a directive");
          }
          expect(printed(parseDirective(text.slice(1), options))).toBe(printed(expected));
          count++;
        },
      });
    }
    expect(count).toBeGreaterThan(500);
  });

  it("puts every node at the tag, and gives every name its own identifier", () => {
    const directive = parseDirective('cost(by: [{ a: "x" }], of: 2)', options);
    const names: Array<number> = [];
    const check = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(check);
      } else if (typeof value === "object" && value !== null && value !== loc) {
        expect(value).toHaveProperty("loc", loc);
        if ("tsIdentifier" in value) {
          names.push(Number(value.tsIdentifier));
        }
        Object.values(value).forEach(check);
      }
    };
    check(directive);
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
  });

  it.each([
    "",
    "1",
    "cost(",
    "cost()",
    "cost(by: $variable)",
    "cost(by: [$variable])",
    "cost @other",
    "cost type Injected { a: ID }",
    'cost "description" scalar Injected',
    'cost(by: "open)',
    "cost } {",
  ])("refuses `%s`", (text) => {
    expect(() => parseDirective(text, options)).toThrow(GraphQLSyntaxError);
  });
});

describe("parseDirectiveDefinition", () => {
  // The specification has no FRAGMENT_VARIABLE_DEFINITION: it is an experiment of graphql-js.
  const LOCATIONS = Object.values(DirectiveLocation).filter(
    (location) => location !== "FRAGMENT_VARIABLE_DEFINITION",
  );

  it.each([
    ["on OBJECT", null, false, ["OBJECT"]],
    ["repeatable on OBJECT | ENUM", null, true, ["OBJECT", "ENUM"]],
    ["cost on\n | OBJECT\n | ENUM", "cost", false, ["OBJECT", "ENUM"]],
    ["cost repeatable on QUERY", "cost", true, ["QUERY"]],
    ["once on QUERY", "once", false, ["QUERY"]],
    ["once_on on QUERY", "once_on", false, ["QUERY"]],
    ["# the name\n , cost on QUERY", "cost", false, ["QUERY"]],
    [", on QUERY", null, false, ["QUERY"]],
    ["# no name\n# at all\r\non QUERY", null, false, ["QUERY"]],
    ["repeatable QUERY", null, true, ["QUERY"]],
    ["repeatable # often\n on, | QUERY", null, true, ["QUERY"]],
    [`all on ${LOCATIONS.join("|")}`, "all", false, LOCATIONS],
  ])("reads `%s`", (text, name, repeatable, locations) => {
    const definition = parseDirectiveDefinition(text, options);
    expect(definition.name?.value ?? null).toBe(name);
    expect(definition.repeatable).toBe(repeatable);
    expect(definition.locations.map(({ value }) => value)).toEqual(locations);
    expect(definition.locations.every((location) => location.loc === loc)).toBe(true);
  });

  it.each([
    "",
    "cost",
    "cost on",
    "cost on NOWHERE",
    "cost on object",
    "cost on OBJECT ENUM",
    "cost(by: Int) on OBJECT",
    "cost @other on OBJECT",
    "cost on OBJECT type Injected { a: ID }",
    "two names on OBJECT",
    "on on OBJECT",
    "on repeatable OBJECT",
    "repeatable",
    "# on OBJECT",
    "repeatable\u00A0on OBJECT",
    `${"#".repeat(50_000)}`,
  ])("refuses `%s`", (text) => {
    expect(() => parseDirectiveDefinition(text, options)).toThrow(GraphQLSyntaxError);
  });
});
