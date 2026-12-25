// Validation rules: what a plugin's rule is given, and the ones Gratos adds to the engine's own.
import { Kind } from "@gqqql/ast";
import type { Directive, Fragment, Node, Operation } from "@gqqql/ast";
import type { ErrorRecord } from "@gqqql/errors";
import type { RuleContext as EngineRuleContext } from "@gqqql/validation";
import { Skip, visitAll } from "@gqqql/visitor";
import type { Visitor } from "@gqqql/visitor";

import { nesting } from "./depth.ts";

/** What a validation rule is given: the schema, the document, where the visit is, and `report`. */
export interface RuleContext extends EngineRuleContext {
  /** Refuses the document. The error's extensions hold `extensions`, and the `coordinate` if any. */
  report(message: string, coordinate?: string, extensions?: ErrorRecord["extensions"]): void;
}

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

/** What a rule reported with extensions, by the coordinate the engine was given in their place. */
export type Reported = Map<string, ErrorRecord>;

/**
 * The rule as the engine runs it. The engine's own `report` takes no extensions, and keeps the
 * coordinate as it is: one that no schema has (`#0`) stands for an error with some, kept in
 * `reported` until `reportedError` puts it back.
 */
export const checkedRule =
  (rule: ValidationRule, reported: Reported) =>
  (context: EngineRuleContext): Visitor => {
    const report: RuleContext["report"] = (message, coordinate, extensions) => {
      // A coordinate that looks like one of the keys gets one too, so none is taken for another.
      if (extensions === undefined && coordinate?.startsWith("#") !== true) {
        context.report(message, coordinate);
        return;
      }
      const key = `#${String(reported.size)}`;
      reported.set(key, {
        message,
        ...(extensions === undefined ? null : { extensions }),
        ...(coordinate === undefined ? null : { coordinate }),
      });
      context.report(message, key);
    };
    // The engine moves its own context through the document, so this is a view of it, not a copy. A
    // rule may spread it: every member is there, as its own.
    const extended = new Proxy(context, {
      // oxlint-disable-next-line quality/no-unknown-returns -- any member of the engine's.
      get: (target, key): unknown =>
        // oxlint-disable-next-line quality/no-reflect-get -- as above.
        key === "report" ? report : Reflect.get(target, key),
    });
    return checkedVisitor(rule(extended));
  };

/** An error of the engine's, or the one a rule reported with extensions. */
export const reportedError = (error: ErrorRecord, reported: Reported): ErrorRecord =>
  reported.get(error.coordinate ?? "") ?? error;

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
