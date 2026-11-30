// connectionOf's page info, as the Cursor Connections spec reads it: with `after`,
// hasPreviousPage says whether edges exist before the `after` edge itself.
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { books } from "../content/samples/connection/books.ts";
import { connectionOf, MAX_PAGE_SIZE } from "../src/schema/Connection.ts";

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

  it("holds at most 50 items: a larger first, or none, gets 50 (docs/plan.html D7)", () => {
    expect(MAX_PAGE_SIZE).toBe(50);
    const items = Array.from({ length: 120 }, (_, index) => index);
    for (const first of [undefined, null, 51, 500]) {
      const page = Effect.runSync(connectionOf(items, (item) => item, { first }));
      expect(
        page.edges.map((edge) => edge.node),
        String(first),
      ).toEqual(items.slice(0, 50));
      expect(page.pageInfo.hasNextPage).toBe(true);
    }
    const first = Effect.runSync(connectionOf(items, (item) => item, { first: 500 }));
    const next = Effect.runSync(
      connectionOf(items, (item) => item, {
        first: 500,
        after: first.pageInfo.endCursor ?? undefined,
      }),
    );
    expect(next.edges.map((edge) => edge.node)).toEqual(items.slice(50, 100));
    expect(Effect.runSync(connectionOf(items, (item) => item, { first: 10 })).edges).toHaveLength(
      10,
    );
  });

  it("the guide's books sample refuses a negative first, and takes first: 0", () => {
    expect(Effect.runSyncExit(books(-1))._tag).toBe("Failure");
    expect(Effect.runSync(books(0)).edges).toEqual([]);
  });
});

describe("the connection spec guide's users sample", () => {
  it("refuses a negative count, and ignores a cursor that names no edge", async () => {
    const { users } = await import("../content/samples/connection-spec/users.ts");
    expect(() => users({ first: -1 })).toThrow("must not be negative");
    expect(() => users({ last: -1 })).toThrow("must not be negative");
    const page = users({ first: 1, after: "bogus" });
    expect(page.edges.map((edge) => edge.cursor)).toEqual(["0"]);
    expect(page.pageInfo.hasPreviousPage).toBe(false);
  });

  it("looks for before among the edges after left, as the spec's algorithm does", async () => {
    const { connectionFromArray } = await import("../content/samples/connection-spec/users.ts");
    const page = connectionFromArray(["a", "b", "c"], { after: "1", before: "0" });
    expect(page.edges.map((edge) => edge.cursor)).toEqual(["2"]);
  });

  it("with last, has a previous page when more edges than last lie between the cursors", async () => {
    const { connectionFromArray } = await import("../content/samples/connection-spec/users.ts");
    const data = ["a", "b", "c", "d", "e"];
    // `first` applies after the spec's HasPreviousPage counts the cursor-bounded edges.
    const both = connectionFromArray(data, { first: 2, last: 3 });
    expect(both.edges.map((edge) => edge.cursor)).toEqual(["0", "1"]);
    expect(both.pageInfo.hasPreviousPage).toBe(true);
    expect(connectionFromArray(data, { last: 5 }).pageInfo.hasPreviousPage).toBe(false);
    expect(connectionFromArray(data, { last: 2 }).pageInfo.hasPreviousPage).toBe(true);
    expect(connectionFromArray(data, { after: "1", last: 3 }).pageInfo.hasPreviousPage).toBe(false);
  });
});
