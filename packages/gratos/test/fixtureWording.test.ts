// Gratos' wording on every schema fixture (docs/plan.html, the rename): no message a fixture
// builds names Grats. A file of its own, so vitest runs it beside upstreamFixtures.test.ts.
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Result } from "effect";
import { createCompilerHost, version as tsVersion } from "#typescript";
import { describe, expect, it } from "vitest";

import { validateGratsOptions } from "../src/upstream/gratsConfig.ts";
import { buildSchemaAndDocResultWithHost } from "../src/upstream/lib.ts";
import { decodeGratsConfig } from "../src/effect/config.ts";
import { GRATOS_WORDING, UPSTREAM_WORDING, withUpstreamWording } from "../src/effect/wording.ts";
import { withUnchangedFiles } from "../src/ts/session.ts";

import {
  cachedHost,
  configOverridesOf,
  effectFixturesDir,
  FIXTURE_COMPILER_OPTIONS,
  fixturesDir,
  messageOf,
  ts7FixturesDir,
  tsVersionSkipReason,
  typesFile,
  variantSkipReason,
} from "./support/schemaFixtures.ts";

/** A diagnostic's text: its message chain and related information, flattened. */
const messagesOf = (diagnostic: {
  readonly messageText: string | DiagnosticChain;
  readonly relatedInformation?: ReadonlyArray<{ readonly messageText: string | DiagnosticChain }>;
}): Array<string> => {
  const chain = (text: string | DiagnosticChain): Array<string> =>
    typeof text === "string"
      ? [text]
      : [text.messageText, ...(text.next ?? []).flatMap((next) => chain(next))];
  return [
    ...chain(diagnostic.messageText),
    ...(diagnostic.relatedInformation ?? []).flatMap((related) => chain(related.messageText)),
  ];
};
interface DiagnosticChain {
  readonly messageText: string;
  readonly next?: ReadonlyArray<DiagnosticChain> | undefined;
}

/** What a shipped message may never say: upstream's name, its site or its repository. */
const UPSTREAM_WORDS = /\bGrats\b|grats\.capt\.dev|captbaritone/;

/**
 * Every message a schema or integration fixture builds, vendored or Gratos', under Gratos'
 * wording and the default libraryImport: the diagnostics' own text, never the formatted report,
 * which quotes fixture source such as `GratsContext`. A throw (an invariant) counts too.
 */
const shippedMessagesOf = (path: string, code: string): Array<string> => {
  const overrides = { nullableByDefault: true, ...configOverridesOf(code) };
  const parsed = validateGratsOptions({
    options: { ...FIXTURE_COMPILER_OPTIONS },
    raw: { grats: overrides },
    errors: [],
    fileNames: [path, typesFile],
  });
  if (parsed.kind === "ERROR") {
    // The vendored validator's messages ("Unknown Grats config option") are not shipped: users'
    // configs go through decodeGratsConfig, whose rejection is the message they see.
    const decoded = decodeGratsConfig(JSON.stringify({ gratos: overrides }));
    return Result.isFailure(decoded) ? [decoded.failure] : ["decodeGratsConfig accepted it"];
  }
  try {
    const result = withUnchangedFiles(() =>
      buildSchemaAndDocResultWithHost(
        parsed.value,
        cachedHost(createCompilerHost(parsed.value.options, true)),
      ),
    );
    return result.kind === "ERROR" ? result.err.flatMap(messagesOf) : [];
  } catch (error) {
    return [messageOf(error)];
  }
};

describe("Gratos' wording on every fixture", () => {
  // The fixtures that report errors, as their snapshots show: a fixture that builds reports no
  // message (the integration fixtures all build), so building it again would check nothing.
  const files = [fixturesDir, ts7FixturesDir, effectFixturesDir].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => join(dir, file))
      .filter((path) => {
        const expected = `${path}.expected.md`;
        return existsSync(expected) && readFileSync(expected, "utf8").includes("### Error Report");
      }),
  );

  // The wording does not depend on TypeScript: one run is enough, and TypeScript 5's (the parity
  // run, vitest.parity.config.ts) builds every fixture several times slower.
  it.skipIf(!tsVersion.startsWith("7."))(
    "builds every fixture's messages without upstream's words",
    () => {
      const found: Array<string> = [];
      let messages = 0;
      for (const path of files) {
        const code = readFileSync(path, "utf8");
        if (tsVersionSkipReason(code) !== undefined || variantSkipReason(path) !== undefined) {
          continue;
        }
        for (const message of shippedMessagesOf(path, code)) {
          messages++;
          if (UPSTREAM_WORDS.test(message)) {
            found.push(`${path}: ${message}`);
          }
        }
      }
      // The sweep reaches the vendored messages that named Grats (hundreds of diagnostics).
      expect(files.length).toBeGreaterThan(200);
      expect(messages).toBeGreaterThan(200);
      expect(found).toEqual([]);
    },
    // One build per fixture that reports errors: slower than one fixture's test on a CI runner.
    300_000,
  );

  it("names Gratos where the same fixture under upstream's wording names Grats", () => {
    const path = join(fixturesDir, "comments", "lineCommentWrongCasing.invalid.ts");
    const code = readFileSync(path, "utf8");
    const ours = shippedMessagesOf(path, code).join("\n");
    const theirs = withUpstreamWording(() => shippedMessagesOf(path, code)).join("\n");
    expect(theirs).toMatch(/\bGrats\b/);
    expect(ours).toBe(
      theirs
        .replaceAll(/\bGrats\b/g, "Gratos")
        .replaceAll(UPSTREAM_WORDING.docs.commentSyntax, GRATOS_WORDING.docs.commentSyntax),
    );
  });
});
