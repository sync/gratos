// The compile playground's code in the address (app/compile/address.ts, docs/plan.html "A compile
// playground", P5): the source round-trips through its base64url, whatever its characters; a
// fragment that is not base64url of UTF-8 text decodes to nothing; the fragment's `code` is found
// beside other parameters; the option (P6) rides along, the default left out; and a link past
// LONG_LINK_CHARS is long.
import { describe, expect, it } from "vitest";

import {
  LONG_LINK_CHARS,
  codeHref,
  decodeSource,
  encodeSource,
  fragmentCode,
  longLinkChars,
} from "../app/compile/address.ts";

describe("the code in the address", () => {
  it("round-trips any source", () => {
    for (const source of [
      "",
      "/** @gqlType */\nexport class User {\n  /** @gqlField */\n  name: string;\n}\n",
      "// Ünïcödé, 日本語, emoji 🧪, and a lone é.\n",
      "a".repeat(10_000),
      "\uFEFFexport class WithABom {}\n",
    ]) {
      const encoded = encodeSource(source);
      expect(encoded).toMatch(/^[\w-]*$/);
      expect(decodeSource(encoded)).toBe(source);
    }
  });

  it("decodes nothing that is not base64url of UTF-8 text", () => {
    // `+`, `/` and `=` are base64, not base64url; "A" alone is a length no base64 has; "_w" is
    // the byte 0xFF, which no UTF-8 text holds.
    for (const encoded of ["a+b", "a/b", "YQ==", "A", "_w", "%41", "not base64"]) {
      expect(decodeSource(encoded), encoded).toBeUndefined();
    }
  });

  it("finds the code in a fragment", () => {
    const source = "export class A {}\n";
    const href = codeHref(source);
    expect(href).toBe(`/compile#code=${encodeSource(source)}`);
    const hash = href.slice(href.indexOf("#"));
    expect(fragmentCode(hash)).toEqual({ kind: "code", source, fields: "nullable" });
    expect(fragmentCode(`${hash}&other=1`)).toEqual({ kind: "code", source, fields: "nullable" });
    expect(fragmentCode("#code=a+b")).toEqual({ kind: "broken" });
    expect(fragmentCode("#content")).toEqual({ kind: "none" });
    expect(fragmentCode("")).toEqual({ kind: "none" });
  });

  it("carries the option beside the code, nothing for the default", () => {
    const source = "export class A {}\n";
    expect(codeHref(source, "nullable")).toBe(codeHref(source));
    for (const fields of ["non-null", "semantic"] as const) {
      const href = codeHref(source, fields);
      expect(href).toBe(`/compile#code=${encodeSource(source)}&fields=${fields}`);
      expect(fragmentCode(href.slice(href.indexOf("#")))).toEqual({ kind: "code", source, fields });
    }
    // An unknown value opens with the default.
    expect(fragmentCode(`#code=${encodeSource(source)}&fields=bogus`)).toEqual({
      kind: "code",
      source,
      fields: "nullable",
    });
  });

  it("is long past 2,000 characters", () => {
    expect(LONG_LINK_CHARS).toBe(2000);
    const at = `https://gratos.dev${"x".repeat(LONG_LINK_CHARS - 18)}`;
    expect(at).toHaveLength(LONG_LINK_CHARS);
    expect(longLinkChars(at)).toBeUndefined();
    expect(longLinkChars(`${at}x`)).toBe(LONG_LINK_CHARS + 1);
  });
});
