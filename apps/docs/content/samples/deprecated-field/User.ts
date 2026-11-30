/** @gqlType */
class User {
  /**
   * @gqlField
   * @deprecated Please use newField instead.
   */
  oldField: string;

  /** @gqlField */
  newField: string;

  constructor(oldField: string, newField: string) {
    this.oldField = oldField;
    this.newField = newField;
  }
}
