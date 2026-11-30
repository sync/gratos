import type { Int } from "gratos";

/** @gqlSubscriptionField */
export async function* countdown(): AsyncIterable<Int> {
  for (let i = 10; i >= 0; i--) {
    await sleep(1);
    yield i;
  }
}

function sleep(s: number) {
  return new Promise((resolve) => setTimeout(resolve, s * 1000));
}

// graphql-js serves no schema without a query type, so this one has a query field too.
/** @gqlQueryField */
export function ping(): string {
  return "pong";
}
