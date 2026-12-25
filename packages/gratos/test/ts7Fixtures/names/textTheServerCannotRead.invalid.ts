/** @gqlType */
type T = {
  /** @gqlField */
  name: string;
};

/** @gqlQueryField */
export function t({ x = "\ud800" }: { x?: string | null }): T {
  return { name: `${x}` };
}
