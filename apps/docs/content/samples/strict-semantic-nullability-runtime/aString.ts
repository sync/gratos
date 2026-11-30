/** @gqlQueryField */
export function aString(): string {
  const someArr: string[] = [];
  return someArr[0]; // Oops! Out of bounds access!
}
