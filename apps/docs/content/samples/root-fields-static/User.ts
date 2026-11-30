/** @gqlType */
export class User {
  constructor(
    /** @gqlField */
    public name: string,
  ) {}

  /** @gqlQueryField */
  static me(): User {
    return new User("Elizabeth");
  }
}
