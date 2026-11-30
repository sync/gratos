// The scalars guide's Date sample (content/samples/scalars-serialization/server.ts) serializes
// and parses only valid dates: `new Date` takes any number, and is invalid out of range.
import { isScalarType, Kind } from "graphql";
import { describe, expect, it } from "vitest";

import { schema } from "../content/samples/scalars-serialization/server.ts";

const DateType = schema.getType("Date");
if (!isScalarType(DateType)) {
  throw new Error("the sample's schema has no Date scalar");
}
// One millisecond past the latest date a Date can hold.
const OUT_OF_RANGE = 8_640_000_000_000_001;

describe("the scalars guide's Date sample", () => {
  it("round-trips a valid date, 0 included", () => {
    expect(DateType.serialize(new Date(0))).toBe(0);
    expect(DateType.parseValue(0)).toEqual(new Date(0));
    expect(DateType.parseLiteral({ kind: Kind.INT, value: "0" }, undefined)).toEqual(new Date(0));
    expect(DateType.parseLiteral({ kind: Kind.STRING, value: "86400000" }, undefined)).toEqual(
      new Date(86_400_000),
    );
  });

  it("refuses an invalid date in serialize, parseValue and parseLiteral", () => {
    expect(() => DateType.serialize(new Date(OUT_OF_RANGE))).toThrow("not a valid date");
    expect(() => DateType.parseValue(OUT_OF_RANGE)).toThrow("not a valid date");
    expect(() =>
      DateType.parseLiteral({ kind: Kind.INT, value: String(OUT_OF_RANGE) }, undefined),
    ).toThrow("not a valid date");
    expect(() =>
      DateType.parseLiteral({ kind: Kind.STRING, value: "tomorrow" }, undefined),
    ).toThrow("not a valid date");
  });
});
