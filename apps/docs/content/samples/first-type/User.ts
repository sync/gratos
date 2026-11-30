import type { Int } from "gratos";

/** A person who uses the app. @gqlType */
export class User {
  /** @gqlField */
  readonly name: string;
  /** @gqlField */
  readonly age: Int;

  constructor(name: string, age: Int) {
    this.name = name;
    this.age = age;
  }

  /** A greeting, from its name. @gqlField */
  greeting(): string {
    return `Hello, ${this.name}!`;
  }
}

/** The user who is signed in. @gqlQueryField */
export function viewer(): User {
  return new User("Ada", 36);
}
