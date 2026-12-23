// { "EXPERIMENTAL__emitResolverMap": true }
import type { GqlInfo } from "../../../Types";

/**
 * A resolver that takes `GqlInfo` works in a resolver map: a function, a method and a static
 * method.
 */
/** @gqlQueryField */
export function path(info: GqlInfo): string {
  return info.fieldName;
}

/** @gqlType */
export class User {
  /** @gqlField */
  name(info: GqlInfo): string {
    return info.fieldName;
  }

  /** @gqlQueryField */
  static me(info: GqlInfo): User {
    return new User();
  }
}
