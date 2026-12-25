// What the compiler asks of gqqql: to read the GraphQL syntax in a docblock, and whether the
// server's engine accepts the schema. gqqql is imported in this file only.
import { Kind as EngineKind } from "@dblechoc/gqqql/ast";
import type { ConstValue, SchemaDocument, TypeSystemDefinition } from "@dblechoc/gqqql/ast";
import { isSyntaxError } from "@dblechoc/gqqql/errors";
import { schemaFromSDL, schemaValidationRules, validateSchema } from "@dblechoc/gqqql/schema";
import type { SchemaError } from "@dblechoc/gqqql/schema";
import { parseSchema } from "@dblechoc/gqqql/schema-parser";

import { Kind } from "./ast.ts";
import type {
  ConstDirectiveNode,
  ConstValueNode,
  Location,
  NameNode,
  TsIdentifier,
} from "./ast.ts";

export type { SchemaError } from "@dblechoc/gqqql/schema";

/** Text that is not the GraphQL syntax expected of it. */
export class GraphQLSyntaxError extends Error {}

const parse = (sdl: string): SchemaDocument => {
  try {
    return parseSchema(sdl);
  } catch (error) {
    throw isSyntaxError(error) ? new GraphQLSyntaxError(`Syntax Error: ${error.message}`) : error;
  }
};

/** The one definition `sdl` holds, which embeds text of the app's: more than one is an error. */
const parseDefinition = (sdl: string, text: string): TypeSystemDefinition => {
  const [definition, extra] = parse(sdl).definitions;
  if (definition === undefined || extra !== undefined) {
    throw new GraphQLSyntaxError(`Syntax Error: Expected one directive, found: ${text}`);
  }
  return definition;
};

/** Builds nodes that are all at one place: docblock text has no ranges of its own. */
interface NodeOptions {
  readonly loc: Location;
  readonly identifier: () => TsIdentifier;
}

const nameNode = (value: string, { loc, identifier }: NodeOptions): NameNode => ({
  kind: Kind.NAME,
  loc,
  value,
  tsIdentifier: identifier(),
});

const valueNode = (value: ConstValue, options: NodeOptions): ConstValueNode => {
  const { loc } = options;
  switch (value.kind) {
    case EngineKind.Int:
      return { kind: Kind.INT, loc, value: value.value };
    case EngineKind.Float:
      return { kind: Kind.FLOAT, loc, value: value.value };
    case EngineKind.String:
      return { kind: Kind.STRING, loc, value: value.value, block: value.block };
    case EngineKind.Boolean:
      return { kind: Kind.BOOLEAN, loc, value: value.value };
    case EngineKind.Null:
      return { kind: Kind.NULL, loc };
    case EngineKind.Enum:
      return { kind: Kind.ENUM, loc, value: value.value };
    case EngineKind.List:
      return { kind: Kind.LIST, loc, values: value.items.map((item) => valueNode(item, options)) };
    case EngineKind.Object:
      return {
        kind: Kind.OBJECT,
        loc,
        fields: value.fields.map((field) => ({
          kind: Kind.OBJECT_FIELD,
          loc,
          name: nameNode(field.name, options),
          value: valueNode(field.value, options),
        })),
      };
  }
};

/** Reads a directive as it is applied, without its `@`: `cost(credits: 10)`. */
export const parseDirective = (text: string, options: NodeOptions): ConstDirectiveNode => {
  const { directives } = parseDefinition(`scalar S @${text}`, text);
  const [directive, extra] = directives;
  if (directive === undefined || extra !== undefined) {
    throw new GraphQLSyntaxError(`Syntax Error: Expected one directive, found: ${text}`);
  }
  return {
    kind: Kind.DIRECTIVE,
    loc: options.loc,
    name: nameNode(directive.name, options),
    arguments: directive.arguments.map((argument) => ({
      kind: Kind.ARGUMENT,
      loc: options.loc,
      name: nameNode(argument.name, options),
      value: valueNode(argument.value, options),
    })),
  };
};

/** What GraphQL ignores between two words: spaces, commas and comments. */
const IGNORED = String.raw`(?:[\uFEFF\t\n\r ,]|#[^\n\r]*(?:[\n\r]|$))*`;

/** The start of a definition without a name. After `repeatable`, the "on" may be left out too. */
const UNNAMED = new RegExp(String.raw`^${IGNORED}(?:on\b|(repeatable)\b${IGNORED}(?:on\b)?)`);

/** Reads what follows a directive's `@` in its definition; the name may be left out. */
export const parseDirectiveDefinition = (
  text: string,
  options: NodeOptions,
): {
  readonly name: NameNode | null;
  readonly repeatable: boolean;
  readonly locations: ReadonlyArray<NameNode>;
} => {
  const unnamed = UNNAMED.exec(text);
  const definition = parseDefinition(
    unnamed === null
      ? `directive @${text}`
      : `directive @_ ${unnamed[1] ?? ""} on ${text.slice(unnamed[0].length)}`,
    text,
  );
  if (
    definition.kind !== EngineKind.DirectiveDefinition ||
    definition.arguments.length > 0 ||
    definition.directives.length > 0
  ) {
    throw new GraphQLSyntaxError('Syntax Error: Expected only `repeatable` before "on".');
  }
  return {
    name: unnamed === null ? nameNode(definition.name, options) : null,
    repeatable: definition.repeatable,
    locations: definition.locations.map((location) => nameNode(location, options)),
  };
};

// Gratos allows a schema without a Query type: a project may be generated in steps.
const RULES = schemaValidationRules.filter((rule) => rule !== "queryRootProvided");

/** Why the server's engine would refuse `sdl`: the rule and the schema coordinate of each error. */
export const schemaErrors = (sdl: string): ReadonlyArray<SchemaError> =>
  // A document has at least one definition, so no definitions is not one it can parse.
  sdl === "" ? [] : validateSchema(schemaFromSDL(parse(sdl)), RULES);
