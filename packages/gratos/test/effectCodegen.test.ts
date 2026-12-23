// The generated `directives`, which no fixture covers for every kind of element.
import { join } from "node:path";

import { buildASTSchema, parse } from "graphql";
import { expect, it } from "vitest";

import { DEFAULT_GRATS_CONFIG } from "../src/compiler/config/config.ts";
import { printExecutableSchema } from "../src/compiler/printSchema.ts";

it("keys each annotation by its element's coordinate, and leaves out the engine's own directives", () => {
  const doc = parse(`
    directive @tag(name: String) on OBJECT | FIELD_DEFINITION | ARGUMENT_DEFINITION | ENUM_VALUE | INPUT_FIELD_DEFINITION
    directive @semanticNonNull(levels: [Int] = [0]) on FIELD_DEFINITION
    type Query @tag(name: "type") {
      greet(who: String @tag(name: "argument"), by: By): String @tag(name: "field") @semanticNonNull
      mood: Mood @deprecated
    }
    input By { name: String @tag(name: "input") }
    enum Mood { HAPPY @tag(name: "value") SAD }`);
  const ts = printExecutableSchema(
    buildASTSchema(doc),
    doc,
    {
      types: {
        Query: {
          greet: { resolver: { kind: "property", name: null } },
          mood: { resolver: { kind: "property", name: null } },
        },
      },
    },
    DEFAULT_GRATS_CONFIG,
    join(import.meta.dirname, "schema.ts"),
  );
  expect(ts.slice(ts.indexOf("fields:"))).toMatchInlineSnapshot(`
    "fields: {},
            directives: {
                Query: [{
                        name: "tag",
                        args: {
                            name: "type"
                        }
                    }],
                "Query.greet": [{
                        name: "tag",
                        args: {
                            name: "field"
                        }
                    }],
                "Query.greet(who:)": [{
                        name: "tag",
                        args: {
                            name: "argument"
                        }
                    }],
                "By.name": [{
                        name: "tag",
                        args: {
                            name: "input"
                        }
                    }],
                "Mood.HAPPY": [{
                        name: "tag",
                        args: {
                            name: "value"
                        }
                    }]
            }
        };
    }
    "
  `);
});
