// Prints the schema as SDL, laid out as graphql-js' `print` does (MIT, see NOTICE), so a
// `schema.graphql` stays the same file whichever GraphQL library is behind Gratos.
import { Kind } from "./ast.ts";
import type {
  ConstArgumentNode,
  ConstDirectiveNode,
  ConstObjectFieldNode,
  ConstValueNode,
  DefinitionNode,
  DocumentNode,
  EnumValueDefinitionNode,
  FieldDefinitionNode,
  InputValueDefinitionNode,
  NamedTypeNode,
  StringValueNode,
  TypeNode,
} from "./ast.ts";

const MAX_LINE_LENGTH = 80;

/** The parts that have text, separated. */
const join = (parts: ReadonlyArray<string>, separator = ""): string =>
  parts.filter((part) => part !== "").join(separator);

const wrap = (start: string, text: string, end = ""): string =>
  text === "" ? "" : start + text + end;

const indent = (text: string): string => wrap("  ", text.replaceAll("\n", "\n  "));

const block = (lines: ReadonlyArray<string>): string =>
  wrap("{\n", indent(join(lines, "\n")), "\n}");

const NAMED_ESCAPES: Readonly<Record<string, string>> = {
  '"': String.raw`\"`,
  "\\": String.raw`\\`,
  "\b": String.raw`\b`,
  "\f": String.raw`\f`,
  "\n": String.raw`\n`,
  "\r": String.raw`\r`,
  "\t": String.raw`\t`,
};

const escaped = (character: string): string =>
  NAMED_ESCAPES[character] ??
  `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;

const printString = (value: string): string =>
  // oxlint-disable-next-line eslint/no-control-regex -- what a GraphQL string must escape.
  `"${value.replaceAll(/[\0-\u001F"\\\u007F-\u009F]/g, escaped)}"`;

const startsWithSpace = (text: string): boolean => /^[\t ]/.test(text);

const printBlockString = (value: string): string => {
  const text = value.replaceAll('"""', String.raw`\"""`);
  const lines = text.split(/\r\n|[\n\r]/g);
  const isSingleLine = lines.length === 1;
  // Every line after the first is indented: the first must not set the common indentation.
  const needsLeadingLine =
    !isSingleLine && lines.slice(1).every((line) => line === "" || startsWithSpace(line));
  const endsWithTripleQuotes = text.endsWith(String.raw`\"""`);
  // A closing quote or backslash would run into the closing `"""`.
  const needsTrailingLine = (value.endsWith('"') && !endsWithTripleQuotes) || value.endsWith("\\");
  const isMultiline =
    !isSingleLine || value.length > 70 || needsTrailingLine || endsWithTripleQuotes;
  const hasLeadingLine =
    (isMultiline && !(isSingleLine && startsWithSpace(value))) || needsLeadingLine;
  return `"""${hasLeadingLine ? "\n" : ""}${text}${isMultiline ? "\n" : ""}"""`;
};

export const printValue = (node: ConstValueNode): string => {
  switch (node.kind) {
    case Kind.INT:
    case Kind.FLOAT:
    case Kind.ENUM:
      return node.value;
    case Kind.STRING:
      return node.block === true ? printBlockString(node.value) : printString(node.value);
    case Kind.BOOLEAN:
      return node.value ? "true" : "false";
    case Kind.NULL:
      return "null";
    case Kind.LIST: {
      const values = node.values.map(printValue);
      const line = `[${join(values, ", ")}]`;
      return line.length > MAX_LINE_LENGTH ? `[\n${indent(join(values, "\n"))}\n]` : line;
    }
    case Kind.OBJECT: {
      const fields = node.fields.map(printNamedValue);
      const line = `{ ${join(fields, ", ")} }`;
      return line.length > MAX_LINE_LENGTH ? block(fields) : line;
    }
  }
};

const printNamedValue = (node: ConstArgumentNode | ConstObjectFieldNode): string =>
  `${node.name.value}: ${printValue(node.value)}`;

export const printType = (node: TypeNode): string => {
  switch (node.kind) {
    case Kind.NAMED_TYPE:
      return node.name.value;
    case Kind.LIST_TYPE:
      return `[${printType(node.type)}]`;
    case Kind.NON_NULL_TYPE:
      return `${printType(node.type)}!`;
  }
};

const printDirectives = (nodes: ReadonlyArray<ConstDirectiveNode> = []): string =>
  join(
    nodes.map(
      (node) =>
        `@${node.name.value}${wrap("(", join((node.arguments ?? []).map(printNamedValue), ", "), ")")}`,
    ),
    " ",
  );

const printDescription = (node: StringValueNode | undefined): string =>
  node === undefined ? "" : `${printValue(node)}\n`;

const printInputValue = (node: InputValueDefinitionNode): string =>
  join([
    printDescription(node.description),
    `${node.name.value}: ${printType(node.type)}`,
    node.defaultValue === undefined ? "" : ` = ${printValue(node.defaultValue)}`,
    wrap(" ", printDirectives(node.directives)),
  ]);

const printArguments = (nodes: ReadonlyArray<InputValueDefinitionNode> = []): string => {
  const args = nodes.map(printInputValue);
  return args.some((arg) => arg.includes("\n"))
    ? `(\n${indent(join(args, "\n"))}\n)`
    : wrap("(", join(args, ", "), ")");
};

const printField = (node: FieldDefinitionNode): string =>
  join([
    printDescription(node.description),
    `${node.name.value}${printArguments(node.arguments)}: ${printType(node.type)}`,
    wrap(" ", printDirectives(node.directives)),
  ]);

const printEnumValue = (node: EnumValueDefinitionNode): string =>
  printDescription(node.description) +
  join([node.name.value, printDirectives(node.directives)], " ");

const printNames = (nodes: ReadonlyArray<NamedTypeNode> = [], separator: string): string =>
  join(nodes.map(printType), separator);

const printBody = (node: DefinitionNode): string => {
  const name = node.name.value;
  const directives = printDirectives(node.directives);
  switch (node.kind) {
    case Kind.SCALAR_TYPE_DEFINITION:
      return join(["scalar", name, directives], " ");
    case Kind.OBJECT_TYPE_DEFINITION:
    case Kind.INTERFACE_TYPE_DEFINITION:
    case Kind.OBJECT_TYPE_EXTENSION:
    case Kind.INTERFACE_TYPE_EXTENSION: {
      const isType =
        node.kind === Kind.OBJECT_TYPE_DEFINITION || node.kind === Kind.OBJECT_TYPE_EXTENSION;
      const isExtension =
        node.kind === Kind.OBJECT_TYPE_EXTENSION || node.kind === Kind.INTERFACE_TYPE_EXTENSION;
      return join(
        [
          isExtension ? "extend" : "",
          isType ? "type" : "interface",
          name,
          wrap("implements ", printNames(node.interfaces, " & ")),
          directives,
          block((node.fields ?? []).map(printField)),
        ],
        " ",
      );
    }
    case Kind.UNION_TYPE_DEFINITION:
      return join(["union", name, directives, wrap("= ", printNames(node.types, " | "))], " ");
    case Kind.ENUM_TYPE_DEFINITION:
      return join(["enum", name, directives, block((node.values ?? []).map(printEnumValue))], " ");
    case Kind.INPUT_OBJECT_TYPE_DEFINITION:
      return join(
        ["input", name, directives, block((node.fields ?? []).map(printInputValue))],
        " ",
      );
    case Kind.DIRECTIVE_DEFINITION:
      return join([
        `directive @${name}${printArguments(node.arguments)}`,
        wrap(" ", directives),
        node.repeatable ? " repeatable" : "",
        ` on ${join(
          node.locations.map((location) => location.value),
          " | ",
        )}`,
      ]);
  }
};

export const print = (document: DocumentNode): string =>
  join(
    document.definitions.map((node) => printDescription(node.description) + printBody(node)),
    "\n\n",
  );
