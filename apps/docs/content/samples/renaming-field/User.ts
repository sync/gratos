/** @gqlType */
export class User {
  name: string;

  /** @gqlField greeting */
  getGreeting(): string {
    return `Hello, ${this.name}`;
  }
}
