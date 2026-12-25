/** @gqlEnum */
type E = "Infinity" | "A";

/** @gqlQueryField */
export function text({ x = "\ud800" }: { x?: string | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function number({ x = 1e400 }: { x?: E | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function valid(): string {
  return "";
}
