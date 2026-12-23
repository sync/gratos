// The scalars guide's Date sample (content/samples/scalars-serialization/server.ts) serializes
// and parses only valid dates: `new Date` takes any number, and is invalid out of range.
import { Kind } from "graphql";
import { describe, expect, it } from "vitest";

import { schema } from "../content/samples/scalars-serialization/server.ts";

const DateType = schema.scalars?.["Date"];
if (
  DateType?.serialize === undefined ||
  DateType.parseValue === undefined ||
  DateType.parseLiteral === undefined
) {
  throw new Error("the sample's schema lacks a Date function");
}
const { serialize, parseValue, parseLiteral } = DateType;
// One millisecond past the latest date a Date can hold.
const OUT_OF_RANGE = 8_640_000_000_000_001;

describe("the scalars guide's Date sample", () => {
  it("round-trips a valid date, 0 included", () => {
    expect(serialize(new Date(0))).toBe(0);
    expect(parseValue(0)).toEqual(new Date(0));
    expect(parseLiteral({ kind: Kind.INT, value: "0" }, undefined)).toEqual(new Date(0));
    expect(parseLiteral({ kind: Kind.STRING, value: "86400000" }, undefined)).toEqual(
      new Date(86_400_000),
    );
  });

  it("refuses an invalid date in serialize, parseValue and parseLiteral", () => {
    expect(() => serialize(new Date(OUT_OF_RANGE))).toThrow("not a valid date");
    expect(() => parseValue(OUT_OF_RANGE)).toThrow("not a valid date");
    expect(() => parseLiteral({ kind: Kind.INT, value: String(OUT_OF_RANGE) }, undefined)).toThrow(
      "not a valid date",
    );
    expect(() => parseLiteral({ kind: Kind.STRING, value: "tomorrow" }, undefined)).toThrow(
      "not a valid date",
    );
  });
});
