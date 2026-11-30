/** @gqlType */
class User {
  // Not deprecated!
  name: string;

  constructor(name: string) {
    this.name = name;
  }

  /**
   * @gqlField name
   * @deprecated Not supported externally any more
   */
  graphQLName(): string {
    return this.name;
  }
}
