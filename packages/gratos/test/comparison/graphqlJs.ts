// What graphql-js says of a schema: the checks the compiler made with it before it moved to the
// server's engine.
import {
  buildASTSchema,
  parse,
  TypeInfo,
  validateSchema,
  ValidationContext,
  ValuesOfCorrectTypeRule,
  visit,
  visitWithTypeInfo,
} from "graphql";
import type { GraphQLError } from "graphql";
import { validateSDL } from "graphql/validation/validate.js";

/** An error's message, and the start of each of its nodes: the first is where it is reported. */
export interface Finding {
  readonly message: string;
  readonly at: ReadonlyArray<number>;
}

const findingOf = ({ message, nodes }: GraphQLError): Finding => ({
  // The compiler does not guess at another name.
  message: message
    .replace(/ Did you mean [^?]*\?$/, "")
    .replace(/\. Did you mean [^?]*\? Found:/, ", found:"),
  at: (nodes ?? []).flatMap((node) => (node.loc === undefined ? [] : [node.loc.start])),
});

export const graphqlJsFindings = (sdl: string): ReadonlyArray<Finding> => {
  const document = parse(sdl);
  const structural = validateSDL(document);
  if (structural.length > 0) {
    return structural.map(findingOf);
  }
  const schema = buildASTSchema(document, { assumeValidSDL: true });
  // Without a location: only that there is no Query type, which Gratos allows.
  const errors = [...validateSchema(schema)].filter(({ nodes }) => nodes !== undefined);
  // The arguments of applied directives. The compiler used to check them last, on their own.
  const typeInfo = new TypeInfo(schema);
  const context = new ValidationContext(schema, document, typeInfo, (error) => {
    errors.push(error);
  });
  visit(document, visitWithTypeInfo(typeInfo, ValuesOfCorrectTypeRule(context)));
  return errors.map(findingOf);
};
