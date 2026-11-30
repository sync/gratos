// Heading anchors are unique on their page (scripts/anchors.ts).
import { describe, expect, it } from "vitest";

import { anchorOf } from "../scripts/anchors.ts";

describe("anchorOf", () => {
  it("never gives two headings of a page the same anchor", () => {
    const used = new Set<string>();
    expect(
      ["Setup", "Setup", "Setup-1", "Return types"].map((text) => anchorOf(text, used)),
    ).toEqual(["setup", "setup-1", "setup-1-1", "return-types"]);
  });
});
