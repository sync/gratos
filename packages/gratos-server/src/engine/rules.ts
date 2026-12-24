// Validation rules: what a plugin's rule is given, and the ones Gratos adds to the engine's own.
import { Kind } from "@dblechoc/gqqql/ast";
import type { Directive, Fragment, Node, SelectionSet, Variable } from "@dblechoc/gqqql/ast";
import type { ErrorRecord } from "@dblechoc/gqqql/errors";
import type {
  RuleContext as EngineRuleContext,
  ValidationRule as EngineRule,
} from "@dblechoc/gqqql/validation";
import { Skip, visitAll } from "@dblechoc/gqqql/visitor";
import type { Visitor } from "@dblechoc/gqqql/visitor";

import { nesting } from "./depth.ts";

/** What a validation rule reads, and how it refuses a document. */
export interface RuleContext extends Omit<EngineRuleContext, "report"> {
  /**
   * Adds an error. `coordinate` is the schema element it is about (`Query.order`), and
   * `extensions` are sent beside the message: `{ code: "TOO_MANY_ALIASES" }`.
   */
  readonly report: (
    message: string,
    coordinate?: string,
    extensions?: ErrorRecord["extensions"],
  ) => void;
}

/** A validation rule: it returns a visitor of the document's nodes. */
export type ValidationRule = (context: RuleContext) => Visitor;

/** The rules of one validation, as the engine runs them, and what they said beside a message. */
export interface PreparedRules {
  readonly rules: ReadonlyArray<EngineRule>;
  /** The engine's error, with what the rule reported beside its message. */
  readonly restore: (error: ErrorRecord) => ErrorRecord;
}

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

/**
 * The rules for one validation. The engine keeps only an error's message and coordinate, so an
 * error with extensions is given to it under a key, and `restore` finds it again.
 */
export const prepareRules = (rules: ReadonlyArray<ValidationRule>): PreparedRules => {
  const reported = new Map<string, Required<Pick<ErrorRecord, "message" | "extensions">>>();
  return {
    rules: rules.map((rule) => (context) => {
      const report: RuleContext["report"] = (message, coordinate, extensions) => {
        if (extensions === undefined) {
          context.report(message, coordinate);
          return;
        }
        const key = `\u0000${String(reported.size)}`;
        reported.set(key, { message, extensions });
        context.report(key, coordinate);
      };
      // oxlint-disable-next-line typescript/no-unsafe-argument -- the engine's context, with our `report`.
      return checkedVisitor(rule(Object.create(context, { report: { value: report } })));
    }),
    restore: (error) => ({ ...error, ...reported.get(error.message) }),
  };
};

/** True for a `@defer` or `@stream` directive. */
export const isIncrementalDirective = ({ name }: Directive): boolean =>
  name === "defer" || name === "stream";

/** Visits a selection set and the fragments it reaches, each once. */
export const visitReached = (
  fragments: ReadonlyMap<string, Fragment>,
  selectionSet: SelectionSet,
  enter: (node: Node) => void,
): void => {
  const reached = new Set<string>();
  const walk = (set: SelectionSet): void => {
    visitAll(set, {
      enter: (node) => {
        enter(node);
        if (node.kind === Kind.FragmentSpread && !reached.has(node.name)) {
          reached.add(node.name);
          const fragment = fragments.get(node.name);
          if (fragment !== undefined) {
            walk(fragment.selectionSet);
          }
        }
      },
    });
  };
  walk(selectionSet);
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
    visitReached(context.fragments, operation.selectionSet, (node) => {
      if (node.kind === Kind.Directive && isIncrementalDirective(node)) {
        context.report(
          `@${node.name} is not supported on mutations: remove it from mutation${name}.`,
        );
      }
    });
    return undefined;
  },
});

/**
 * Refuses a nullable variable as the value of a @oneOf input's field, also when it has a default,
 * which the engine accepts: a client may still send null for it.
 */
export const OneOfVariablesRule: ValidationRule = (context) => {
  const used = new Map<Variable, string | undefined>();
  return {
    enter: (node) => {
      const input = context.frame.input;
      if (node.kind === Kind.Variable && input?.oneOf === true) {
        used.set(node, input.coordinate);
      }
      return undefined;
    },
    leave: (document) => {
      if (document.kind !== Kind.Document || used.size === 0) {
        return undefined;
      }
      for (const operation of document.definitions) {
        if (operation.kind !== Kind.Operation) {
          continue;
        }
        const defaulted = new Set(
          operation.variables
            // Without a default, the engine refuses it itself.
            .filter(
              ({ type, defaultValue }) =>
                type.kind !== Kind.NonNullType && (defaultValue?.kind ?? Kind.Null) !== Kind.Null,
            )
            .map(({ name }) => name),
        );
        if (defaulted.size === 0) {
          continue;
        }
        visitReached(context.fragments, operation.selectionSet, (node) => {
          if (node.kind === Kind.Variable && used.has(node) && defaulted.has(node.name)) {
            context.report(
              `Variable $${node.name} must be non-null, to be the value of a @oneOf input's field.`,
              used.get(node),
            );
          }
        });
      }
      return undefined;
    },
  };
};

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
