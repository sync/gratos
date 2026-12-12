import { Kind } from "graphql";
import type { DefinitionNode, DocumentNode, FieldDefinitionNode, Location } from "graphql";

import { OPERATION_TYPES } from "../Extractor.ts";
import { extend, nullThrows } from "../utils/helpers.ts";

/** Collect extensions in source order. An extension may precede its definition or
 * supply the only declaration of an operation root. */
export function mergeDefinitions(doc: DocumentNode): DocumentNode {
  const definitions: Array<DefinitionNode> = [];
  const extensions = new Map<string, Array<FieldDefinitionNode>>();
  const roots = new Map<string, Location>();
  const explicit = new Set<string>();
  for (const node of doc.definitions) {
    switch (node.kind) {
      case Kind.OBJECT_TYPE_EXTENSION:
      case Kind.INTERFACE_TYPE_EXTENSION: {
        if (node.directives || node.interfaces) {
          throw new Error("Unexpected directives or interfaces on Extension");
        }
        const name = node.name.value;
        if (node.kind === Kind.OBJECT_TYPE_EXTENSION && OPERATION_TYPES.has(name)) {
          roots.set(name, nullThrows(node.name.loc));
        }
        if (node.fields?.length) {
          const fields = extensions.get(name);
          if (fields === undefined) {
            extensions.set(name, [...node.fields]);
          } else {
            extend(fields, node.fields);
          }
        }
        break;
      }
      case Kind.SCALAR_TYPE_EXTENSION:
      case Kind.ENUM_TYPE_EXTENSION:
      case Kind.SCHEMA_EXTENSION:
        throw new Error(`Unexpected ${node.kind}`);
      default:
        if (node.kind === Kind.OBJECT_TYPE_DEFINITION && OPERATION_TYPES.has(node.name.value)) {
          explicit.add(node.name.value);
        }
        definitions.push(node);
    }
  }

  // Map iteration preserves the first extension's position and the last one's location.
  for (const [value, loc] of roots) {
    if (!explicit.has(value)) {
      definitions.push({
        kind: Kind.OBJECT_TYPE_DEFINITION,
        loc,
        name: { kind: Kind.NAME, value, loc, tsIdentifier: -1 },
        hasTypeNameField: false,
      });
    }
  }

  // Attach to every definition, including duplicates that SDL validation must still see.
  for (let index = 0; index < definitions.length; index++) {
    const node = definitions[index];
    if (node.kind === Kind.OBJECT_TYPE_DEFINITION || node.kind === Kind.INTERFACE_TYPE_DEFINITION) {
      const fields = extensions.get(node.name.value);
      if (fields !== undefined) {
        definitions[index] = {
          ...node,
          fields: node.fields ? [...node.fields, ...fields] : fields,
        };
      }
    }
  }
  return { ...doc, definitions };
}
