// The playground's cost estimate (docs/plan.html D7): an upper bound on the work, and the size of
// the answer, of an operation, computed before it runs. Depth and page size alone do not bound the
// total: 50 pages, each with 50 related pages and their HTML, is about 44 MiB of JSON at a depth
// of 6. The estimate walks the selected operation, fragments included, with the request's
// variables:
//
// - every field costs 1, but a field whose value can be large (a page's HTML, a sample's
//   highlighted source: FIELD_COSTS in limits.ts) costs its size in KiB;
// - a list multiplies the cost of each item by its length: a connection's edges by the
//   connection's `first` (a literal or a variable; MAX_PAGE_SIZE when it is missing, null or
//   larger), any other list by MAX_PAGE_SIZE;
// - every field counts, so each alias of a field counts again, and so does a field selected twice;
//   a deferred fragment and a streamed list count as if they were not deferred, and so does a
//   field under @skip or @include.
//
// The server refuses an operation whose estimate is over PLAYGROUND_LIMITS.maxCost (maxCost(), in
// src/playground/server.ts), and the content pipeline links no block that costs more
// (playgroundProblems, in src/playground/rules.ts). No import of the server: the pipeline runs it.
import {
  getNamedType,
  getNullableType,
  isCompositeType,
  isListType,
  Kind,
  SchemaMetaFieldDef,
  TypeMetaFieldDef,
  TypeNameMetaFieldDef,
} from "graphql";
import type {
  DocumentNode,
  ExecutionArgs,
  FieldNode,
  FragmentDefinitionNode,
  GraphQLCompositeType,
  GraphQLField,
  GraphQLSchema,
  OperationDefinitionNode,
  SelectionSetNode,
  ValueNode,
} from "graphql";

import { FIELD_COSTS, MAX_PAGE_SIZE, WORK_COSTS } from "./limits.ts";

/** A field's cost: its size (FIELD_COSTS) or its work (WORK_COSTS); every other field costs 1. */
const fieldCosts = new Map<string, number>([
  ...Object.entries(FIELD_COSTS),
  ...Object.entries(WORK_COSTS),
]);

/** A field's definition on `parent`, the introspection fields included. */
const fieldOf = (
  schema: GraphQLSchema,
  parent: GraphQLCompositeType,
  name: string,
): GraphQLField<unknown, unknown> | undefined => {
  if (name === "__typename") {
    return TypeNameMetaFieldDef;
  }
  if (parent === schema.getQueryType()) {
    if (name === "__schema") {
      return SchemaMetaFieldDef;
    }
    if (name === "__type") {
      return TypeMetaFieldDef;
    }
  }
  return "getFields" in parent ? parent.getFields()[name] : undefined;
};

/**
 * The estimated cost of `operation` (see the top of this file), with `variables` as the request
 * sent them. The document is assumed valid: a field or fragment the schema lacks costs 1.
 */
export const operationCost = (
  schema: GraphQLSchema,
  document: DocumentNode,
  operation: OperationDefinitionNode,
  variables: ExecutionArgs["variableValues"] = undefined,
): number => {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }
  const defaults = new Map<string, ValueNode>();
  for (const definition of operation.variableDefinitions ?? []) {
    if (definition.defaultValue !== undefined) {
      defaults.set(definition.variable.name.value, definition.defaultValue);
    }
  }

  /** The length of a list a connection's `first` asks for: at most MAX_PAGE_SIZE. */
  const firstOf = (field: FieldNode): number => {
    const argument = field.arguments?.find((node) => node.name.value === "first");
    let value: unknown;
    if (argument?.value.kind === Kind.INT) {
      value = Number(argument.value.value);
    } else if (argument?.value.kind === Kind.VARIABLE) {
      const name = argument.value.name.value;
      const given =
        variables !== undefined && variables !== null && Object.hasOwn(variables, name)
          ? variables[name]
          : undefined;
      const fallback = defaults.get(name);
      value = given === undefined && fallback?.kind === Kind.INT ? Number(fallback.value) : given;
    }
    return typeof value === "number" && Number.isInteger(value)
      ? Math.min(Math.max(value, 0), MAX_PAGE_SIZE)
      : MAX_PAGE_SIZE;
  };

  // A fragment's cost depends on its type and on the length of the edges it may reach (the
  // connection above it): measured once per pair, so a fragment spread many times is walked once.
  const measured = new Map<string, number>();

  const selectionCost = (
    set: SelectionSetNode,
    parent: GraphQLCompositeType,
    edges: number,
  ): number => {
    let total = 0;
    for (const selection of set.selections) {
      switch (selection.kind) {
        case Kind.FIELD:
          total += fieldCost(selection, parent, edges);
          break;
        case Kind.INLINE_FRAGMENT: {
          const type =
            selection.typeCondition === undefined
              ? parent
              : schema.getType(selection.typeCondition.name.value);
          total += selectionCost(
            selection.selectionSet,
            isCompositeType(type) ? type : parent,
            edges,
          );
          break;
        }
        case Kind.FRAGMENT_SPREAD: {
          const fragment = fragments.get(selection.name.value);
          if (fragment === undefined) {
            total += 1;
            break;
          }
          const key = `${fragment.name.value}:${String(edges)}`;
          let cost = measured.get(key);
          if (cost === undefined) {
            // Validation refuses a fragment cycle; a cycle met here costs nothing more.
            measured.set(key, 0);
            const type = schema.getType(fragment.typeCondition.name.value);
            cost = selectionCost(
              fragment.selectionSet,
              isCompositeType(type) ? type : parent,
              edges,
            );
            measured.set(key, cost);
          }
          total += cost;
          break;
        }
      }
    }
    return total;
  };

  const fieldCost = (node: FieldNode, parent: GraphQLCompositeType, edges: number): number => {
    const definition = fieldOf(schema, parent, node.name.value);
    if (definition === undefined) {
      return 1;
    }
    const weight = fieldCosts.get(`${parent.name}.${definition.name}`) ?? 1;
    const nullable = getNullableType(definition.type);
    const list = isListType(nullable);
    // A connection's edges are as long as its `first`; any other list, MAX_PAGE_SIZE.
    const length = !list
      ? 1
      : definition.name === "edges" && parent.name.endsWith("Connection")
        ? edges
        : MAX_PAGE_SIZE;
    if (node.selectionSet === undefined) {
      return weight * length;
    }
    const type = getNamedType(definition.type);
    if (!isCompositeType(type)) {
      return weight * length;
    }
    // The `edges` under this field are as long as its own `first`.
    const below = definition.args.some((argument) => argument.name === "first")
      ? firstOf(node)
      : MAX_PAGE_SIZE;
    return weight + length * selectionCost(node.selectionSet, type, below);
  };

  const root =
    operation.operation === "query"
      ? schema.getQueryType()
      : operation.operation === "mutation"
        ? schema.getMutationType()
        : schema.getSubscriptionType();
  return root === null || root === undefined
    ? 0
    : selectionCost(operation.selectionSet, root, MAX_PAGE_SIZE);
};
