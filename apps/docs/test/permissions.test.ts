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

  /** The answer `role` gets to QUERY. */
  const ask = async (role: Role): Promise<ExecutionResult> => {
    const server = createServer<Ctx>({ schema, context: () => ({ role }) });
    const response = await server.handle(
      new Request("http://localhost/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: QUERY }),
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

  it("reads the annotation where Gratos writes it", () => {
    expect(getSchema().directives).toEqual({
      "Query.getAllUsers": [{ name: "assert", args: { is: "ADMIN" } }],
    });
  });
});
