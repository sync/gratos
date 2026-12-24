/** A value or a Promise of it. */
export type PromiseOrValue<T> = T | Promise<T>;

/** A Promise as graphql-js tells one (isPromiseLike): a value whose `then` is a function. */
export const isPromiseLike = <T>(value: T | Promise<T>): value is Promise<T> =>
  ((typeof value === "object" && value !== null) || typeof value === "function") &&
  "then" in value &&
  typeof value.then === "function";
