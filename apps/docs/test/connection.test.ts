// connectionOf's page info, as the Cursor Connections spec reads it: with `after`,
// hasPreviousPage says whether edges exist before the `after` edge itself.
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { connectionOf } from "../src/schema/Connection.ts";

const page = (after: string | undefined) =>
  Effect.runSync(connectionOf(["a", "b", "c"], (item) => item, { first: 1, after }));

describe("connectionOf", () => {
  it("has a previous page only when an edge comes before the after edge", () => {
    const first = page(undefined);
    expect(first.pageInfo.hasPreviousPage).toBe(false);
    const second = page(first.pageInfo.endCursor ?? undefined);
    expect(second.edges.map((edge) => edge.node)).toEqual(["b"]);
    expect(second.pageInfo.hasPreviousPage).toBe(false);
    const third = page(second.pageInfo.endCursor ?? undefined);
    expect(third.edges.map((edge) => edge.node)).toEqual(["c"]);
    expect(third.pageInfo.hasPreviousPage).toBe(true);
    expect(third.pageInfo.hasNextPage).toBe(false);
  });
});
