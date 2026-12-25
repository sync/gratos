import { Kind } from "../graphql/ast.ts";
import type {
  DocumentNode,
  InterfaceTypeDefinitionNode,
  ObjectTypeDefinitionNode,
  UnionTypeDefinitionNode,
} from "../graphql/ast.ts";

/** The object types a value of an abstract type may have, in a valid schema. */
export const possibleTypes = (
  doc: DocumentNode,
  type: InterfaceTypeDefinitionNode | UnionTypeDefinitionNode,
): Array<ObjectTypeDefinitionNode> => {
  const objects = doc.definitions.filter((node) => node.kind === Kind.OBJECT_TYPE_DEFINITION);
  return type.kind === Kind.UNION_TYPE_DEFINITION
    ? (type.types ?? []).flatMap(({ name }) =>
        objects.filter((object) => object.name.value === name.value),
      )
    : objects.filter((object) =>
        object.interfaces?.some(({ name }) => name.value === type.name.value),
      );
};
