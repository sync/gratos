import type { Float, Int, ID } from "gratos";

/** @gqlType */
class Calculator {
  /** @gqlField */
  id: ID;
  /** @gqlField */
  round(args: { float: Float }): Int {
    return Math.round(args.float);
  }
}
