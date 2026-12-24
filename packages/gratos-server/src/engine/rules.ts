// Validation rules: what a plugin's rule is given, and the ones Gratos adds to the engine's own.
import { Kind } from "@dblechoc/gqqql/ast";
import type { Directive, Fragment, Node, Operation } from "@dblechoc/gqqql/ast";
import type { RuleContext } from "@dblechoc/gqqql/validation";
import { Skip, visitAll } from "@dblechoc/gqqql/visitor";
import type { Visitor } from "@dblechoc/gqqql/visitor";

import { nesting } from "./depth.ts";

export type { RuleContext };

/** A validation rule: it returns a visitor of the document's nodes. */
export type ValidationRule = (context: RuleContext) => Visitor;

/**
 * The visitor, or an error for one of graphql-js' (`{ Field: … }`): the engine calls `enter` and
 * `leave` only, so a limit written for graphql-js would let every document through.
 */
const checkedVisitor = (visitor: Visitor): Visitor => {
  const unknown = Object.keys(visitor).find((name) => name !== "enter" && name !== "leave");
  if (unknown !== undefined) {
    throw new TypeError(
      `gratos-server: a validation rule's visitor has "${unknown}", which is never called. It has enter and leave only: compare node.kind with a Kind of gratos-server/graphql.`,
    );
  }
  return visitor;
};

/** The rule as the engine runs it. */
export const checkedRule =
  (rule: ValidationRule): ValidationRule =>
  (context) =>
    checkedVisitor(rule(context));

/** True for a `@defer` or `@stream` directive. */
export const isIncrementalDirective = ({ name }: Directive): boolean =>
  name === "defer" || name === "stream";

/** Visits an operation and the fragments it reaches, each once, with their own directives. */
export const visitReached = (
  fragments: ReadonlyMap<string, Fragment>,
  operation: Operation,
  enter: (node: Node) => void,
): void => {
  const reached = new Set<string>();
  const walk = (definition: Operation | Fragment): void => {
    visitAll(definition, {
      enter: (node) => {
        enter(node);
        if (node.kind === Kind.FragmentSpread && !reached.has(node.name)) {
          reached.add(node.name);
          const fragment = fragments.get(node.name);
          if (fragment !== undefined) {
            walk(fragment);
          }
        }
      },
    });
  };
  walk(operation);
};

/**
 * Rejects @defer and @stream on mutation operations, in the operation itself or in any fragment it
 * reaches, whatever their `if` argument: a deferred write could outlive the shutdown drain. The
 * core runs it on every document validated against a schema that declares either directive.
 */
export const NoIncrementalMutationsRule: ValidationRule = (context) => ({
  enter: (operation) => {
    if (operation.kind !== Kind.Operation || operation.operation !== "mutation") {
      return undefined;
    }
    const name = operation.name === null ? "" : ` "${operation.name}"`;
    visitReached(context.fragments, operation, (node) => {
      if (node.kind === Kind.Directive && isIncrementalDirective(node)) {
        context.report(
          `@${node.name} is not supported on mutations: remove it from mutation${name}.`,
        );
      }
    });
    return undefined;
  },
});

const INTROSPECTION_LISTS = new Set(["fields", "interfaces", "possibleTypes", "inputFields"]);
const MAX_INTROSPECTION_LISTS = 3;

/**
 * Refuses an introspection that nests a type's lists three deep, whose answer grows with the cube
 * of the schema: `__schema { types { fields { type { fields { type { fields { name } } } } } } }`.
 */
export const IntrospectionDepthRule: ValidationRule = (context) => ({
  enter: (node) => {
    if (
      node.kind !== Kind.Field ||
      node.selectionSet === null ||
      (node.name !== "__schema" && node.name !== "__type")
    ) {
      return undefined;
    }
    const depth = nesting(context.fragments, node.selectionSet, (name) =>
      INTROSPECTION_LISTS.has(name),
    );
    if (depth >= MAX_INTROSPECTION_LISTS) {
      context.report("Maximum introspection depth exceeded");
    }
    return Skip;
  },
});
