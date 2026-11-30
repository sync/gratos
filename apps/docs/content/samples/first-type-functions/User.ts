import type { Int } from "gratos";

/** A person using the app. @gqlType */
export type User = {
  /** @gqlField */
  readonly name: string;
  /** @gqlField */
  readonly age: Int;
};

/** Greets them by name. @gqlField */
export function greeting(user: User): string {
  return `Hello, ${user.name}!`;
}

/** The signed-in user. @gqlQueryField */
export function viewer(): User {
  return { name: "Ada", age: 36 };
}
