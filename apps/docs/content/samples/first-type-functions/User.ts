import type { Int } from "gratos";

/** A person who uses the app. @gqlType */
export type User = {
  /** @gqlField */
  readonly name: string;
  /** @gqlField */
  readonly age: Int;
};

/** A greeting, from its name. @gqlField */
export function greeting(user: User): string {
  return `Hello, ${user.name}!`;
}

/** The user who is signed in. @gqlQueryField */
export function viewer(): User {
  return { name: "Ada", age: 36 };
}
