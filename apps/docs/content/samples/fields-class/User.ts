/** @gqlType */
class User {
  /**
   * A description of some field.
   * @gqlField
   */
  someField: string;

  constructor(someField: string) {
    this.someField = someField;
  }

  /** @gqlField */
  myField(): string {
    return "Hello World";
  }
}
