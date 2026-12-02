import type { Int } from "gratos";

/** A person using the app. @gqlType */
export class User {
  /** @gqlField */
  readonly name: string;
  /** @gqlField */
  readonly age: Int;

  constructor(name: string, age: Int) {
    this.name = name;
    this.age = age;
  }

  /** Greets them by name. @gqlField */
  greeting(): string {
    return `Hello, ${this.name}!`;
  }
}

/** The signed-in user. @gqlQueryField */
export function viewer(): User {
  return new User("Ada", 36);
}
