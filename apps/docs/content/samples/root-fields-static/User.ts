/** @gqlType */
export class User {
  /** @gqlField */
  name: string;

  constructor(name: string) {
    this.name = name;
  }

  /** @gqlQueryField */
  static me(): User {
    return new User("Elizabeth");
  }
}
