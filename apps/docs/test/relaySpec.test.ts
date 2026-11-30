// The site's schema and the Relay guide's samples (content/relay.md) follow the two specs Relay
// reads: Global Object Identification (Node.id is an ID!, on the interface and on every type that
// implements it) and Cursor Connections (a connection's pageInfo is a PageInfo!, whose page flags
// are Boolean! and whose cursors are there). Checked on the SDL the gratos CLI generates, which
// codegen:check keeps in step with the TypeScript.
import { readFileSync } from "node:fs";

import { buildSchema, isInterfaceType, isNonNullType, isObjectType } from "graphql";
import type { GraphQLField, GraphQLSchema } from "graphql";
import { describe, expect, it } from "vitest";

/** Each schema, and whether it has a Node interface and connections. */
const SCHEMAS = [
  { file: "src/generated/schema.graphql", nodes: true, connections: true },
  { file: "content/samples/node/generated/schema.graphql", nodes: true, connections: false },
  { file: "content/samples/connection/generated/schema.graphql", nodes: false, connections: true },
];

const load = (file: string): GraphQLSchema =>
  buildSchema(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));

/** A field's type, as SDL (`ID!`), or undefined when there is no such field. */
const typeOf = (field: GraphQLField<unknown, unknown> | undefined): string | undefined =>
  field === undefined ? undefined : String(field.type);

describe.each(SCHEMAS)("$file", ({ file, nodes, connections: hasConnections }) => {
  const schema = load(file);
  const types = Object.values(schema.getTypeMap()).filter((type) => !type.name.startsWith("__"));

  it("types every Node's id as ID!", () => {
    const node = schema.getType("Node");
    expect(node !== undefined && node !== null).toBe(nodes);
    if (!nodes) {
      return;
    }
    expect(isInterfaceType(node)).toBe(true);
    if (!isInterfaceType(node)) {
      return;
    }
    const implementers = schema.getPossibleTypes(node);
    expect(implementers.length).toBeGreaterThan(0);
    const ids = Object.fromEntries(
      [node, ...implementers].map((type) => [type.name, typeOf(type.getFields()["id"])]),
    );
    expect(ids).toEqual(Object.fromEntries(Object.keys(ids).map((name) => [name, "ID!"])));
  });

  it("gives every connection a PageInfo! with Boolean! page flags and both cursors", () => {
    const connections = types.filter(
      (type) => isObjectType(type) && type.name.endsWith("Connection"),
    );
    expect(connections.length > 0).toBe(hasConnections);
    if (!hasConnections) {
      return;
    }
    for (const connection of connections) {
      if (isObjectType(connection)) {
        expect(typeOf(connection.getFields()["pageInfo"]), connection.name).toBe("PageInfo!");
      }
    }
    const pageInfo = schema.getType("PageInfo");
    expect(isObjectType(pageInfo)).toBe(true);
    if (!isObjectType(pageInfo)) {
      return;
    }
    const fields = pageInfo.getFields();
    expect({
      hasNextPage: typeOf(fields["hasNextPage"]),
      hasPreviousPage: typeOf(fields["hasPreviousPage"]),
    }).toEqual({ hasNextPage: "Boolean!", hasPreviousPage: "Boolean!" });
    for (const cursor of ["startCursor", "endCursor"]) {
      const field = fields[cursor];
      expect(field, cursor).toBeDefined();
      expect(
        String(field === undefined || !isNonNullType(field.type) ? field?.type : field.type.ofType),
      ).toBe("String");
    }
  });
});
