/** @gqlType */
type $User = {
  /** @gqlField */
  café: string;
};

/** @gqlQueryField */
export function user(args: { größe: string }): $User {
  return { café: args.größe };
}
