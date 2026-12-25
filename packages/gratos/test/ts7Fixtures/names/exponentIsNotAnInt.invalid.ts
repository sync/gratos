import type { Float, Int } from "../../../src/compiler/Types.ts";

/** @gqlQueryField */
export function small({ x = 1e-7 }: { x?: Int | null }): string {
  return `${x}`;
}

/** @gqlQueryField */
export function asFloat({ x = 1e-7 }: { x?: Float | null }): string {
  return `${x}`;
}
