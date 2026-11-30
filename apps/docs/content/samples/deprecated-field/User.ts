/** @gqlType */
class User {
  /**
   * @gqlField
   * @deprecated Please use myNewField instead.
   */
  oldField: string;

  /** @gqlField */
  newField: string;

  constructor(oldField: string, newField: string) {
    this.oldField = oldField;
    this.newField = newField;
  }
}
