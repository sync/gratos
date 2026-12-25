import type { FieldDefinitionNode } from "../../graphql/ast.ts";
import * as ts from "#typescript";
import { type ResolverArgument, type ResolverDefinition, type Metadata } from "../metadata.ts";
import TSAstBuilder from "./TSAstBuilder.ts";
import {
  isEffectField,
  optionalMethodCall,
} from "./fieldMarkers.ts";

const RESOLVER_ARGS = ["source", "args", "context", "info"] as const;

const F = ts.factory;

/**
 * Codegen specifically for generating resolver methods for a given field.
 * Having this separate from the other codegen classes allows it to be used
 * for any codegen that needs to generate resolver methods.
 */
export default class ResolverCodegen {
  _derivedContextNames: Map<string, string> = new Map();
  public ts: TSAstBuilder;
  public _resolvers: Metadata;
  constructor(ts: TSAstBuilder, _resolvers: Metadata) {
    this.ts = ts;
    this._resolvers = _resolvers;
  }
  resolveMethod(
    fieldName: string,
    methodName: string,
    parentTypeName: string,
    field?: FieldDefinitionNode,
  ): ts.MethodDeclaration | null {
    const { resolver } = this._resolvers.types[parentTypeName][fieldName];
    if (
      this.isDefaultResolverSignature(fieldName, resolver) &&
      !isEffectField(field)
    ) {
      return null;
    }

    switch (resolver.kind) {
      case "property":
        return this.ts.method(
          methodName,
          [this.ts.param("source")],
          [
            F.createReturnStatement(
              F.createPropertyAccessExpression(
                F.createIdentifier("source"),
                F.createIdentifier(resolver.name ?? fieldName),
              ),
            ),
          ],
          false,
        );
      case "method": {
        const args = resolver.arguments ?? [];
        const isAsync = args.some(usesAsyncDerivedContext);
        return this.ts.method(
          methodName,
          extractUsedParams(args, true).map((name) => this.ts.param(name)),
          [
            F.createReturnStatement(
              (optionalMethodCall(field)
                ? (callee: ts.Expression, args: ts.Expression[]) =>
                    F.createCallChain(
                      callee,
                      F.createToken(ts.SyntaxKind.QuestionDotToken),
                      [],
                      args,
                    )
                : (callee: ts.Expression, args: ts.Expression[]) =>
                    F.createCallExpression(callee, [], args))(
                F.createPropertyAccessExpression(
                  F.createIdentifier("source"),
                  F.createIdentifier(resolver.name ?? fieldName),
                ),
                args.map((arg) => {
                  return this.resolverParam(arg);
                }),
              ),
            ),
          ],
          isAsync,
        );
      }
      case "function": {
        const resolverName = formatResolverFunctionVarName(
          parentTypeName,
          fieldName,
        );
        this.ts.importUserConstruct(
          resolver.path,
          resolver.exportName,
          resolverName,
          false,
        );
        const args = resolver.arguments ?? [];
        const isAsync = args.some(usesAsyncDerivedContext);
        return this.ts.method(
          methodName,
          extractUsedParams(args).map((name) => this.ts.param(name)),
          [
            F.createReturnStatement(
              F.createCallExpression(
                F.createIdentifier(resolverName),
                undefined,
                args.map((arg) => {
                  return this.resolverParam(arg);
                }),
              ),
            ),
          ],
          isAsync,
        );
      }
      case "staticMethod": {
        // Note: This name is guaranteed to be unique, but for static methods, it
        // means we import the same class multiple times with multiple names.
        const resolverName = formatResolverFunctionVarName(
          parentTypeName,
          fieldName,
        );
        this.ts.importUserConstruct(
          resolver.path,
          resolver.exportName,
          resolverName,
          false,
        );
        const args = resolver.arguments ?? [];
        const isAsync = args.some(usesAsyncDerivedContext);
        return this.ts.method(
          methodName,
          extractUsedParams(args).map((name) => this.ts.param(name)),
          [
            F.createReturnStatement(
              F.createCallExpression(
                F.createPropertyAccessExpression(
                  F.createIdentifier(resolverName),
                  F.createIdentifier(resolver.name),
                ),
                undefined,
                args.map((arg) => {
                  return this.resolverParam(arg);
                }),
              ),
            ),
          ],
          isAsync,
        );
      }
      default:
        // @ts-expect-error
        throw new Error(`Unexpected resolver kind ${fieldDefinition.kind}`);
    }
  }
  isDefaultResolverSignature(
    fieldName: string,
    signature: ResolverDefinition,
  ): boolean {
    switch (signature.kind) {
      case "property":
        return signature.name == null || fieldName === signature.name;
      case "method":
        return false;
      case "function":
        return false;
      case "staticMethod":
        return false;
    }
  }
  // Either `args`, `context`, `info`, or a positional argument like
  // `args.someArg`.
  resolverParam(arg: ResolverArgument): ts.Expression {
    switch (arg.kind) {
      case "argumentsObject":
        return F.createIdentifier("args");
      case "context":
        return F.createIdentifier("context");
      case "information":
        return F.createIdentifier("info");
      case "source":
        return F.createIdentifier("source");
      case "named":
        return F.createPropertyAccessExpression(
          F.createIdentifier("args"),
          F.createIdentifier(arg.name),
        );
      case "derivedContext": {
        const localName = this.getDerivedContextName(arg.path, arg.exportName);
        this.ts.importUserConstruct(arg.path, arg.exportName, localName, false);
        const callExpr = F.createCallExpression(
          F.createIdentifier(localName),
          undefined,
          arg.args.map((arg) => this.resolverParam(arg)),
        );
        // If the derived context is async, we need to await it
        if (arg.async) {
          return F.createAwaitExpression(callExpr);
        }
        return callExpr;
      }

      default:
        // @ts-expect-error
        throw new Error(`Unexpected resolver kind ${arg.kind}`);
    }
  }

  // Derived contexts are not anchored to anything that we know to be
  // globally unique, like GraphQL type names, so must ensure this name is
  // unique within our module. However, we want to avoid generating a new
  // name for the same derived context more than once.
  getDerivedContextName(path: string, exportName: string | null): string {
    const key = `${path}:${exportName ?? ""}`;
    let name = this._derivedContextNames.get(key);
    if (name == null) {
      name = this.ts.getUniqueName(exportName ?? "deriveContext");
      this._derivedContextNames.set(key, name);
    }
    return name;
  }
}

// Here we try to avoid including unused args.
//
// Unused trailing args are trimmed, unused intermediate args are prefixed with
// an underscore.
function extractUsedParams(
  resolverParams: ResolverArgument[],
  includeSource: boolean = false,
): string[] {
  const wrapperArgs: string[] = [];

  let adding = false;
  for (let i = RESOLVER_ARGS.length - 1; i >= 0; i--) {
    const name = RESOLVER_ARGS[i];
    const used =
      resolverParams.some((param) => {
        switch (name) {
          case "source":
            return param.kind === "source";
          case "args":
            return param.kind === "named" || param.kind === "argumentsObject";
          case "context":
            // Recursively check if this arg uses context.
            return usesContext(param);
          case "info":
            return param.kind === "information";
          default:
            throw new Error(`Unexpected resolver kind ${name}`);
        }
      }) ||
      (name === "source" && includeSource);

    if (used) {
      adding = true;
    }
    if (!adding) {
      continue;
    }

    wrapperArgs.unshift(used ? name : `_${name}`);
  }
  return wrapperArgs;
}

// A param only uses context if it is the root context value, or if it is a
// derived context value that directly or transitively uses the root context
// value. So, we need a recursive function to check if a param uses context.
function usesContext(param: ResolverArgument) {
  switch (param.kind) {
    case "context":
      return true;
    case "derivedContext":
      return param.args.some(usesContext);
    default:
      return false;
  }
}

// Check if any param is or uses an async derived context
function usesAsyncDerivedContext(param: ResolverArgument): boolean {
  switch (param.kind) {
    case "derivedContext":
      return param.async || param.args.some(usesAsyncDerivedContext);
    default:
      return false;
  }
}

function formatResolverFunctionVarName(
  parentTypeName: string,
  fieldName: string,
): string {
  const parent = parentTypeName[0].toLowerCase() + parentTypeName.slice(1);
  const field = fieldName[0].toUpperCase() + fieldName.slice(1);
  return `${parent}${field}Resolver`;
}
