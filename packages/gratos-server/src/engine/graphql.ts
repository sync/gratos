// gratos-server/graphql: what a validation rule or a cost guard needs to read a document and a
// schema. The syntax tree, the visitor and the type lookups are gqqql's: they work with the
// documents and schemas the hooks receive, and with nothing graphql-js made.
export { Kind } from "@dblechoc/gqqql/ast";
export type {
  Argument,
  Directive,
  Document,
  Field,
  Fragment,
  FragmentSpread,
  InlineFragment,
  Node,
  Operation,
  Selection,
  SelectionSet,
  TypeRef,
  Value,
  VariableDefinition,
} from "@dblechoc/gqqql/ast";
export {
  getField,
  inputType,
  isCompositeType,
  isInputType,
  isOutputType,
  outputType,
  possibleTypes,
  rootType,
  unwrapType,
} from "@dblechoc/gqqql/schema";
export type {
  CompositeType,
  Field as SchemaField,
  InputType,
  NamedType,
  OutputType,
  Schema,
} from "@dblechoc/gqqql/schema";
export { Break, Next, Skip, visit, visitAll } from "@dblechoc/gqqql/visitor";
export type { VisitFlow, VisitInfo, Visitor } from "@dblechoc/gqqql/visitor";
export { parseDocument as parse } from "./documents.ts";
export type { RuleContext, ValidationRule } from "./rules.ts";
