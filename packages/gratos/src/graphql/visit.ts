import { Kind } from "./ast.ts";
import type { ASTNode } from "./ast.ts";

type NodeKind = ASTNode["kind"];

/** The nodes beneath each kind of node, in the order graphql-js visits them. */
const CHILDREN: Readonly<Record<NodeKind, ReadonlyArray<string>>> = {
  [Kind.NAME]: [],
  [Kind.DOCUMENT]: ["definitions"],
  [Kind.INT]: [],
  [Kind.FLOAT]: [],
  [Kind.STRING]: [],
  [Kind.BOOLEAN]: [],
  [Kind.NULL]: [],
  [Kind.ENUM]: [],
  [Kind.LIST]: ["values"],
  [Kind.OBJECT]: ["fields"],
  [Kind.OBJECT_FIELD]: ["name", "value"],
  [Kind.ARGUMENT]: ["name", "value"],
  [Kind.DIRECTIVE]: ["name", "arguments"],
  [Kind.NAMED_TYPE]: ["name"],
  [Kind.LIST_TYPE]: ["type"],
  [Kind.NON_NULL_TYPE]: ["type"],
  [Kind.SCALAR_TYPE_DEFINITION]: ["description", "name", "directives"],
  [Kind.OBJECT_TYPE_DEFINITION]: ["description", "name", "interfaces", "directives", "fields"],
  [Kind.FIELD_DEFINITION]: ["description", "name", "arguments", "type", "directives"],
  [Kind.INPUT_VALUE_DEFINITION]: ["description", "name", "type", "defaultValue", "directives"],
  [Kind.INTERFACE_TYPE_DEFINITION]: ["description", "name", "interfaces", "directives", "fields"],
  [Kind.UNION_TYPE_DEFINITION]: ["description", "name", "directives", "types"],
  [Kind.ENUM_TYPE_DEFINITION]: ["description", "name", "directives", "values"],
  [Kind.ENUM_VALUE_DEFINITION]: ["description", "name", "directives"],
  [Kind.INPUT_OBJECT_TYPE_DEFINITION]: ["description", "name", "directives", "fields"],
  [Kind.DIRECTIVE_DEFINITION]: ["description", "name", "arguments", "directives", "locations"],
  [Kind.OBJECT_TYPE_EXTENSION]: ["description", "name", "interfaces", "directives", "fields"],
  [Kind.INTERFACE_TYPE_EXTENSION]: ["description", "name", "interfaces", "directives", "fields"],
};

/** What to do on entering a node, by its kind: return another node of that kind to replace it. */
export type Visitor = {
  readonly [K in NodeKind]?: (
    node: Extract<ASTNode, { readonly kind: K }>,
  ) => Extract<ASTNode, { readonly kind: K }> | undefined | void;
};

type Handler = (node: ASTNode) => ASTNode | undefined;

const isNode = (value: unknown): value is ASTNode =>
  typeof value === "object" && value !== null && "kind" in value;

/**
 * Walks `root`, a node before what is beneath it, and returns it with the replacements made. What
 * is beneath a replacement is visited, instead of what it replaced. No node is changed: one that
 * has no replacement beneath it is the same object in the result.
 */
export const visit = <N extends ASTNode>(root: N, visitor: Visitor): N => {
  const walk = (node: ASTNode): ASTNode => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a kind's handler takes that kind.
    const enter = visitor[node.kind] as Handler | undefined;
    const entered = enter?.(node) ?? node;
    const replaced = new Map<string, ASTNode | ReadonlyArray<ASTNode>>();
    const properties = new Map<string, unknown>(Object.entries(entered));
    for (const key of CHILDREN[entered.kind]) {
      const child = properties.get(key);
      if (isNode(child)) {
        const walked = walk(child);
        if (walked !== child) {
          replaced.set(key, walked);
        }
      } else if (Array.isArray(child)) {
        const nodes = child.filter(isNode);
        const walked = nodes.map(walk);
        if (walked.some((item, index) => item !== nodes[index])) {
          replaced.set(key, walked);
        }
      }
    }
    return replaced.size === 0
      ? entered
      : Object.assign({ ...entered }, Object.fromEntries(replaced));
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a node is replaced by its kind.
  return walk(root) as N;
};
