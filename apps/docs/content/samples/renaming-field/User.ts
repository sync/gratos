/** @gqlType */
export class User {
  name: string;

  constructor(name: string) {
    this.name = name;
  }

  /** @gqlField greeting */
  getGreeting(): string {
    return `Hello, ${this.name}`;
  }
}
