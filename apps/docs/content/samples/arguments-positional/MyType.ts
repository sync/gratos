/** @gqlType */
class MyType {
  /** @gqlField */
  myField(greeting: string): string {
    return `${greeting} World`;
  }
}
