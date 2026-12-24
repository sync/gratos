// The Permissions page's directive sample runs on its generated schema
// (content/samples/permissions-directives/): applyRolePermissions finds the `@assert` annotation
// in the schema's `directives` and guards the field, so the permitted role reads
// it and another role is refused. A reader that found no directives would leave the field
// unguarded, and the refused case would pass (docs/plan.html, "Gratos names", N2).
import { createServer } from "gratos-server";
import type { ExecutionResult } from "graphql";
import { beforeAll, describe, expect, it } from "vitest";

import { applyRolePermissions } from "../content/samples/permissions-directives/applyRolePermissions.ts";
import type { Ctx, Role } from "../content/samples/permissions-directives/directives.ts";
import { getSchema } from "../content/samples/permissions-directives/generated/schema.ts";

const QUERY = "{ getAllUsers { name } }";

beforeAll(() => {
  // getAllUsers.ts reads a `db` it only declares.
  Object.assign(globalThis, { db: { queryAllUsers: () => [{ name: "Ada" }] } });
});

describe("the permission directive sample", () => {
  const schema = applyRolePermissions(getSchema());

  /** The answer `role` gets to `query`, on the `served` schema. */
  const ask = async (role: Role, served = schema, query = QUERY): Promise<ExecutionResult> => {
    const server = createServer<Ctx>({ schema: served, context: () => ({ role }) });
    const response = await server.handle(
      new Request("http://localhost/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
      }),
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server answers a GraphQL result.
    return (await response.json()) as ExecutionResult;
  };

  it("lets the role the directive names read the field", async () => {
    expect(await ask("ADMIN")).toEqual({ data: { getAllUsers: [{ name: "Ada" }] } });
  });

  it("refuses every other role", async () => {
    const result = await ask("USER");
    expect(result.data).toEqual({ getAllUsers: null });
    expect(result.errors?.map((error) => error.message)).toEqual([
      "You do not have permission to access this field.",
    ]);
  });

  it("guards an annotation Gratos copied from an interface to the types that implement it", async () => {
    // What Gratos generates for an `@assert` on a function field over an interface.
    const assert = [{ name: "assert", args: { is: "ADMIN" } }];
    const guarded = applyRolePermissions({
      typeDefs: `
        interface Person { secret: String }
        type User implements Person { secret: String }
        type Query { me: Person }`,
      fields: {
        "Query.me": { resolve: () => ({ __typename: "User" }) },
        "User.secret": { resolve: () => "s3cret" },
      },
      directives: { "Person.secret": assert, "User.secret": assert },
    });
    expect(await ask("ADMIN", guarded, "{ me { secret } }")).toEqual({
      data: { me: { secret: "s3cret" } },
    });
    expect((await ask("USER", guarded, "{ me { secret } }")).data).toEqual({
      me: { secret: null },
    });
  });

  it("reads the annotation where Gratos writes it", () => {
    expect(getSchema().directives).toEqual({
      "Query.getAllUsers": [{ name: "assert", args: { is: "ADMIN" } }],
    });
  });
});
