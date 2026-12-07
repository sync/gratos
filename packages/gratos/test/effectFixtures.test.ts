// Gratos' Effect-aware compiler fixtures (not vendored): Effect.Effect, Stream.Stream and the
// codegen markers, through upstream's schema fixture transformer (test/support/schemaFixtures.ts).
// A file of its own, so vitest runs it beside upstreamFixtures.test.ts.
import { defineFixtureSuite } from "./support/fixtureRunner.ts";
import { effectFixturesDir, schemaFixtureTransformer } from "./support/schemaFixtures.ts";

defineFixtureSuite({
  name: "effectFixtures",
  fixturesDir: effectFixturesDir,
  testFilePattern: /\.ts$/,
  ignoreFilePattern: /^README\.md$/,
  transformer: schemaFixtureTransformer(effectFixturesDir),
});
