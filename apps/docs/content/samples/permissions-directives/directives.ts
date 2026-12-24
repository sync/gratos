import { GqlError } from "gratos-server";

/** @gqlContext */
export type Ctx = {
  role: Role;
};

/** @gqlEnum */
export type Role = "ADMIN" | "USER" | "GUEST";

/**
 * Indicates that a field require the specified roles to access.
 * @gqlDirective assert on FIELD_DEFINITION
 */
export function requiresRole(args: { is: Role }, context: Ctx): void {
  if (args.is !== context.role) {
    // Using `GqlError` here ensures `maskErrors()` does not mask the error.
    throw new GqlError("You do not have permission to access this field.");
  }
}
