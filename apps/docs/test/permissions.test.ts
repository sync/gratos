// The Permissions page's directive sample runs on its generated schema
// (content/samples/permissions-directives/): applyRolePermissions finds the `@assert` annotation
// in the field's `extensions.gratos.directives` and guards the field, so the permitted role reads
// it and another role is refused. A reader that found no directives would leave the field
// unguarded, and the refused case would pass (docs/plan.html, "Gratos names", N2).
import { graphql } from "graphql";
import { beforeAll, describe, expect, it } from "vitest";

import { applyRolePermissions } from "../content/samples/permissions-directives/applyRolePermissions.ts";
import { getSchema } from "../content/samples/permissions-directives/generated/schema.ts";

const QUERY = "{ getAllUsers { name } }";

beforeAll(() => {
  // getAllUsers.ts reads a `db` it only declares.
  Object.assign(globalThis, { db: { queryAllUsers: () => [{ name: "Ada" }] } });
});

describe("the permission directive sample", () => {
  const schema = applyRolePermissions(getSchema());

  it("lets the role the directive names read the field", async () => {
    const result = await graphql({ schema, source: QUERY, contextValue: { role: "ADMIN" } });
    expect(result).toEqual({ data: { getAllUsers: [{ name: "Ada" }] } });
  });

  it("refuses every other role", async () => {
    const result = await graphql({ schema, source: QUERY, contextValue: { role: "USER" } });
    expect(result.data).toEqual({ getAllUsers: null });
    expect(result.errors?.map((error) => error.message)).toEqual([
      "You do not have permission to access this field.",
    ]);
  });

  it("reads the annotation where Gratos writes it", () => {
    const field = getSchema().getQueryType()?.getFields()["getAllUsers"];
    expect(field?.extensions).toEqual({
      gratos: { directives: [{ name: "assert", args: { is: "ADMIN" } }] },
    });
  });
});
