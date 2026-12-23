/** A Promise as graphql-js tells one (isPromise): an object whose `then` is a function. */
export const isPromiseLike = <T>(value: T | Promise<T>): value is Promise<T> =>
  typeof value === "object" &&
  value !== null &&
  "then" in value &&
  typeof value.then === "function";
