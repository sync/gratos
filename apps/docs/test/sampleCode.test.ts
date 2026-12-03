// The code a docs sample's "Try it" opens (scripts/sampleCode.ts, docs/plan.html P8), from files in
// memory: one file as it is; several as their list joins them; and every refusal, each naming the
// sample (and the file). test/compiler.test.ts checks the real samples' links.
import { describe, expect, it } from "vitest";

import { checkJoined, JOINED, sampleCode } from "../scripts/sampleCode.ts";

const TYPE = "/** @gqlType */\nexport type User = { /** @gqlField */ name: string };\n";
const QUERY = "/** @gqlQueryField */\nexport function me(): string {\n  return '';\n}\n";

describe("a sample's code", () => {
  it("is a one-file sample's file, byte for byte", () => {
    expect(sampleCode("one", "User.ts", { "User.ts": TYPE })).toBe(TYPE);
  });

  it("is a listed file alone as it is, and several under their names, in the list's order", () => {
    const files = { "a.ts": TYPE, "b.ts": QUERY, "server.ts": "export {};\n" };
    expect(sampleCode("s", "a.ts", files, { s: ["a.ts"] })).toBe(TYPE);
    expect(sampleCode("s", "b.ts", files, { s: ["b.ts", "a.ts"] })).toBe(
      `// b.ts\n${QUERY}\n// a.ts\n${TYPE}`,
    );
    // Trailing whitespace is trimmed, and one newline ends each file.
    expect(sampleCode("s", "a.ts", { "a.ts": "x\n\n", "b.ts": "y" }, { s: ["a.ts", "b.ts"] })).toBe(
      "// a.ts\nx\n\n// b.ts\ny\n",
    );
  });

  it("refuses a sample with several files and no list", () => {
    expect(() => sampleCode("s", "a.ts", { "a.ts": TYPE, "b.ts": QUERY }, {})).toThrow(
      "s has several .ts files (a.ts, b.ts)",
    );
  });

  it("refuses a list that names a missing file, names one twice, or starts elsewhere", () => {
    const files = { "a.ts": TYPE, "b.ts": QUERY };
    expect(() => sampleCode("s", "a.ts", files, { s: ["a.ts", "c.ts"] })).toThrow(
      "s: JOINED lists c.ts, which the sample does not have.",
    );
    expect(() => sampleCode("s", "a.ts", files, { s: ["a.ts", "a.ts"] })).toThrow(
      "s: JOINED lists a.ts twice.",
    );
    expect(() => sampleCode("s", "a.ts", files, { s: ["b.ts", "a.ts"] })).toThrow(
      "s: JOINED's first file must be the caption's, a.ts, not b.ts.",
    );
  });

  it("refuses a file that imports another by a relative path, in each form", () => {
    for (const line of [
      'import { x } from "./x.ts";',
      "import type { X } from '../x.ts';",
      'export * from "./x.ts";',
      'export { x } from "./x.ts";',
      'import "./x.ts";',
      'const x = await import("./x.ts");',
      "type X = import ( '../x.ts' ).X;",
      'import { x }\nfrom\n  "./x.ts";',
    ]) {
      expect(() => sampleCode("one", "a.ts", { "a.ts": `${line}\n${TYPE}` }), line).toThrow(
        "one/a.ts imports a file by a relative path",
      );
      // A listed file of several too, and only a listed one.
      expect(
        () => sampleCode("s", "a.ts", { "a.ts": TYPE, "b.ts": line }, { s: ["a.ts", "b.ts"] }),
        line,
      ).toThrow("s/b.ts imports a file by a relative path");
      expect(sampleCode("s", "a.ts", { "a.ts": TYPE, "b.ts": line }, { s: ["a.ts"] })).toBe(TYPE);
    }
  });

  it("keeps a package import, and a path that is not relative", () => {
    for (const line of [
      'import { GraphQLError } from "graphql";',
      'import { Effect } from "effect";',
      'import x from "node:fs";',
      'const path = "./not-an-import.ts";',
    ]) {
      const code = `${line}\n${TYPE}`;
      expect(sampleCode("one", "a.ts", { "a.ts": code }), line).toBe(code);
    }
  });
});

describe("the list of joined files", () => {
  it("names only samples with several files", () => {
    expect(() => checkJoined({ s: 2, t: 1 }, { s: ["a.ts"] })).not.toThrow();
    expect(() => checkJoined({ t: 1 }, { s: ["a.ts"] })).toThrow(
      "JOINED lists s, which is not a sample.",
    );
    expect(() => checkJoined({ s: 1 }, { s: ["a.ts"] })).toThrow(
      "JOINED lists s, which has 1 .ts file: only a sample with several needs a list.",
    );
  });

  it("holds the three samples with several files", () => {
    expect(Object.keys(JOINED).toSorted()).toEqual([
      "permissions-directives",
      "scalars-serialization",
      "schema-merging",
    ]);
  });
});
