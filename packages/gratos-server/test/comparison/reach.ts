// How far up a failed field's null goes, by graphql-js's types.
import {
  getNamedType,
  getNullableType,
  isCompositeType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  Kind,
  parse,
} from "graphql";
import type { GraphQLSchema, GraphQLType, SelectionSetNode } from "graphql";

export type Path = ReadonlyArray<string | number>;

/** The path of the nearest value that can be null, at the failed field or above it. */
export type Reach = (failed: Path) => Path;

/** One use of a response key: its type, and what it selects. */
interface Use {
  readonly type: GraphQLType | null | undefined;
  readonly selectionSet: SelectionSetNode | undefined;
}

/** `reach` for the errors of `query`. */
export const reachIn = (schema: GraphQLSchema, query: string): Reach => {
  const document = parse(query);
  const operation = document.definitions.find(({ kind }) => kind === Kind.OPERATION_DEFINITION);
  if (operation?.kind !== Kind.OPERATION_DEFINITION) {
    throw new Error("no operation");
  }
  const fragments = new Map(
    document.definitions.flatMap((definition) =>
      definition.kind === Kind.FRAGMENT_DEFINITION ? [[definition.name.value, definition]] : [],
    ),
  );

  /** Every use of the response key `key` in a selection set, across its fragments. */
  const uses = (key: string, typeName: string, { selections }: SelectionSetNode): Array<Use> =>
    selections.flatMap((selection) => {
      if (selection.kind === Kind.FIELD) {
        if ((selection.alias ?? selection.name).value !== key) {
          return [];
        }
        const parent = schema.getType(typeName);
        const field =
          isObjectType(parent) || isInterfaceType(parent)
            ? parent.getFields()[selection.name.value]
            : undefined;
        return field === undefined
          ? []
          : [{ type: field.type, selectionSet: selection.selectionSet }];
      }
      const fragment =
        selection.kind === Kind.FRAGMENT_SPREAD ? fragments.get(selection.name.value) : selection;
      return fragment === undefined
        ? []
        : uses(key, fragment.typeCondition?.name.value ?? typeName, fragment.selectionSet);
    });

  return (failed) => {
    let selected: ReadonlyArray<Use> = [
      { type: schema.getRootType(operation.operation), selectionSet: operation.selectionSet },
    ];
    let nearest = 0;
    for (const [index, key] of failed.entries()) {
      selected = selected.flatMap(({ type, selectionSet }) => {
        if (typeof key === "number") {
          const list = getNullableType(type);
          return isListType(list) ? [{ type: list.ofType, selectionSet }] : [];
        }
        const named = getNamedType(type);
        return isCompositeType(named) && selectionSet !== undefined
          ? uses(key, named.name, selectionSet)
          : [];
      });
      if (selected.length === 0) {
        throw new Error(`nothing is selected at ${JSON.stringify(failed)}`);
      }
      if (selected.every(({ type }) => !isNonNullType(type))) {
        nearest = index + 1;
      }
    }
    return failed.slice(0, nearest);
  };
};
