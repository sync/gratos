/** A value or a Promise of it. */
export type PromiseOrValue<T> = T | Promise<T>;

/** A Promise as the engine tells one: a value whose `then` is a function. */
export const isPromiseLike = <T>(value: T | PromiseLike<T>): value is PromiseLike<T> =>
  ((typeof value === "object" && value !== null) || typeof value === "function") &&
  "then" in value &&
  typeof value.then === "function";
