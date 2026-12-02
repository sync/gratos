/** Where an order stands. @gqlEnum */
export type Status =
  /** Placed, not yet shipped. */
  | "OPEN"
  /** On its way. */
  | "SHIPPED"
  /** Called off before it shipped. */
  | "CANCELLED";

/** The status of the latest order. @gqlQueryField */
export function latestStatus(): Status {
  return "OPEN";
}
