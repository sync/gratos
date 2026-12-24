// The scalars guide's Date sample (content/samples/scalars-serialization/server.ts) serializes
// and parses only valid dates: `new Date` takes any number, and is invalid out of range.
import { describe, expect, it } from "vitest";

import { schema } from "../content/samples/scalars-serialization/server.ts";

const DateType = schema.scalars?.["Date"];
if (DateType?.serialize === undefined || DateType.parseValue === undefined) {
  throw new Error("the sample's schema lacks a Date function");
}
const { serialize, parseValue } = DateType;
// One millisecond past the latest date a Date can hold.
const OUT_OF_RANGE = 8_640_000_000_000_001;

describe("the scalars guide's Date sample", () => {
  it("round-trips a valid date, 0 included", () => {
    expect(serialize(new Date(0))).toBe(0);
    expect(parseValue(0)).toEqual(new Date(0));
  });

  it("refuses an invalid date in serialize and parseValue", () => {
    expect(() => serialize(new Date(OUT_OF_RANGE))).toThrow("not a valid date");
    expect(() => parseValue(OUT_OF_RANGE)).toThrow("not a valid date");
    expect(() => parseValue("tomorrow")).toThrow("not a number");
  });
});
