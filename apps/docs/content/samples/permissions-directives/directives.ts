import { GraphQLError } from "graphql";

/** @gqlContext */
export type Ctx = {
  role: Role;
};

/** @gqlEnum */
export enum Role {
  ADMIN = "ADMIN",
  USER = "USER",
  GUEST = "GUEST",
}

/**
 * Indicates that a field require the specified roles to access.
 * @gqlDirective assert on FIELD_DEFINITION
 */
export function requiresRole(args: { is: Role }, context: Ctx): void {
  if (args.is !== context.role) {
    // Using `GraphQLError` here ensures `maskErrors()` does not mask the error.
    throw new GraphQLError("You do not have permission to access this field.");
  }
}
