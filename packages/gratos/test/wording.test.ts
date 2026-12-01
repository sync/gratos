// The compiler's wording (src/effect/wording.ts, docs/plan.html "Gratos names"): Gratos' by
// default, upstream's only inside withUpstreamWording, restored even when the scope throws. The
// internal-error messages, which no fixture reaches, name Gratos too.
import { buildSchema } from "graphql";
import { describe, expect, it } from "vitest";

import { DEFAULT_GRATS_CONFIG } from "../src/effect/config.ts";
import {
  GRATOS_WORDING,
  UPSTREAM_WORDING,
  withUpstreamWording,
  wording,
} from "../src/effect/wording.ts";
import { issueUrl } from "../src/upstream/Errors.ts";
import { libraryName } from "../src/upstream/Extractor.ts";
import { SEMANTIC_NON_NULL_DIRECTIVE } from "../src/upstream/publicDirectives.ts";
import { invariant, nullThrows } from "../src/upstream/utils/helpers.ts";
import { validateSemanticNullability } from "../src/upstream/validations/validateSemanticNullability.ts";

const thrown = (f: () => void): string => {
  try {
    f();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a throw");
};

describe("wording()", () => {
  it("is Gratos' by default, and upstream's only inside withUpstreamWording", () => {
    expect(wording()).toBe(GRATOS_WORDING);
    expect(withUpstreamWording(() => wording())).toBe(UPSTREAM_WORDING);
    expect(wording()).toBe(GRATOS_WORDING);
  });

  it("restores Gratos' wording when the scope throws", () => {
    expect(() =>
      withUpstreamWording(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(wording()).toBe(GRATOS_WORDING);
  });

  it("restores the outer wording after a nested scope", () => {
    withUpstreamWording(() => {
      withUpstreamWording(() => undefined);
      expect(wording()).toBe(UPSTREAM_WORDING);
    });
    expect(wording()).toBe(GRATOS_WORDING);
  });

  it("is read when a message is built, not at module load", () => {
    expect(libraryName()).toBe("Gratos");
    expect(issueUrl()).toBe("https://github.com/sync/gratos/issues");
    expect(withUpstreamWording(() => [libraryName(), issueUrl()])).toEqual([
      "Grats",
      "https://github.com/captbaritone/grats/issues",
    ]);
  });

  it("never names upstream in Gratos' wording", () => {
    expect(JSON.stringify(GRATOS_WORDING)).not.toMatch(/grats\b|grats\.capt|captbaritone/i);
  });
});

describe("the internal-error messages", () => {
  it("invariant names Gratos", () => {
    const message = thrown(() => invariant(false, "a broken promise"));
    expect(message).toBe(
      "Gratos Error. Invariant failed: a broken promise. This error represents an error in Gratos. Please report it.",
    );
  });

  it("nullThrows names Gratos", () => {
    expect(thrown(() => nullThrows(null))).toBe(
      "Gratos Error. Expected value to be non-nullish. This error represents an error in Gratos. Please report it.",
    );
  });

  it("the semantic-nullability check names Gratos", () => {
    // An implementor without the interface's field: graphql-js validation would reject it, so only
    // a schema built without validation reaches the check's throw.
    const schema = buildSchema(
      `directive @${SEMANTIC_NON_NULL_DIRECTIVE}(levels: [Int] = [0]) on FIELD_DEFINITION
       interface Node { name: String @${SEMANTIC_NON_NULL_DIRECTIVE} }
       type User implements Node { id: String }
       type Query { node: Node }`,
      { assumeValid: true, assumeValidSDL: true },
    );
    const message = thrown(() =>
      validateSemanticNullability(schema, {
        ...DEFAULT_GRATS_CONFIG,
        strictSemanticNullability: true,
      }),
    );
    expect(message).toContain("This is a bug in Gratos. Please report it.");
  });
});
