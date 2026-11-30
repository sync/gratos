// A card's description (app/site.ts): the target page's first sentence, when it reads whole on a
// card.
import { describe, expect, it } from "vitest";

import { CARD_DESCRIPTION_LENGTH, cardDescription } from "../app/site.ts";

/** A sentence of `length` characters. */
const sentence = (length: number) => `${"a".repeat(length - 1)}.`;

describe("cardDescription", () => {
  it("is the first sentence", () => {
    expect(cardDescription("Types are classes. They have fields.")).toBe("Types are classes.");
    expect(cardDescription("  No end  ")).toBe("No end");
  });

  it("is nothing for no text, or a sentence that introduces a list", () => {
    expect(cardDescription(null)).toBeUndefined();
    expect(cardDescription(undefined)).toBeUndefined();
    expect(cardDescription("")).toBeUndefined();
    expect(cardDescription("Put it directly before a:")).toBeUndefined();
  });

  it("is nothing for a sentence too long to read whole on the narrowest card", () => {
    expect(cardDescription(sentence(CARD_DESCRIPTION_LENGTH))).toBe(
      sentence(CARD_DESCRIPTION_LENGTH),
    );
    expect(cardDescription(sentence(CARD_DESCRIPTION_LENGTH + 1))).toBeUndefined();
    // Docblock tags' first sentence, 170 characters.
    expect(
      cardDescription(
        "To build a GraphQL schema from your code, mark the TypeScript declarations the schema should include with special JSDoc tags, such as /** @gqlType */ or /** @gqlField */.",
      ),
    ).toBeUndefined();
  });
});
