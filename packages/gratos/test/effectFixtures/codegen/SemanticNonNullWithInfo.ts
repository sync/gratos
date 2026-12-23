// { "strictSemanticNullability": true }
import { Effect } from "effect";
import type { GqlInfo } from "../../../Types";

/** @gqlType */
export class User {
  /** The marker, on a method that takes `GqlInfo`. */
  /** @gqlField */
  name(info: GqlInfo): Effect.Effect<string> {
    return Effect.succeed(info.fieldName);
  }

  /** `GqlInfo` alone: no marker. */
  /** @gqlField */
  path(info: GqlInfo): string {
    return info.fieldName;
  }

  /** The marker, on a method with no parameter. */
  /** @gqlField */
  greeting(): Effect.Effect<string> {
    return Effect.succeed("hi");
  }
}

/** @gqlQueryField */
export function me(info: GqlInfo): User {
  return new User();
}
