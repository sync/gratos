// The types of the `#typescript` facade, under their TypeScript 5 names: the compiler engine is
// typechecked against them, so a node the engine reads is typed as TypeScript 7 really has it.
import type {
  Declaration,
  MethodSignatureDeclaration,
  PropertySignatureDeclaration,
  Statement,
} from "typescript/ast";

import type { Diagnostic } from "./diagnostics.ts";
import type { FacadeChecker, FacadeProgram, FacadeSymbol } from "./program.ts";

export type {
  ArrayLiteralExpression,
  ArrowFunction,
  Block,
  BooleanLiteral,
  ClassDeclaration,
  ClassElement,
  CommentKind,
  CommentRange,
  Declaration,
  EntityName,
  EnumDeclaration,
  ExclamationToken,
  Expression,
  FunctionDeclaration,
  GetAccessorDeclaration,
  HeritageClauseElement,
  Identifier,
  ImportDeclaration,
  InterfaceDeclaration,
  JSDoc,
  JSDocComment,
  JSDocTag,
  JsxElement,
  JsxFragment,
  MemberName,
  MethodDeclaration,
  Modifier,
  Node,
  NodeArray,
  ObjectBindingPattern,
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  ParameterDeclaration,
  PropertyAssignment,
  PropertyDeclaration,
  QuestionToken,
  ShorthandPropertyAssignment,
  SourceFile,
  Statement,
  TypeAliasDeclaration,
  TypeElement,
  TypeLiteralNode,
  TypeNode,
  TypeParameterDeclaration,
  TypeReferenceNode,
  UnionTypeNode,
  VariableDeclaration,
  VariableStatement,
} from "typescript/ast";
export type {
  Diagnostic,
  DiagnosticRelatedInformation,
  FormatDiagnosticsHost,
} from "./diagnostics.ts";
export type { CompilerHost, CompilerOptions, ParsedCommandLine } from "./program.ts";

export type DeclarationStatement = Statement & Declaration;
export type PropertySignature = PropertySignatureDeclaration;
export type MethodSignature = MethodSignatureDeclaration;
export type Program = FacadeProgram;
export type TypeChecker = FacadeChecker;
export type Symbol = FacadeSymbol;

/** A diagnostic with a place in a file, as TypeScript 5 types it. */
export interface DiagnosticWithLocation extends Diagnostic {
  readonly file: NonNullable<Diagnostic["file"]>;
  readonly start: number;
  readonly length: number;
}
