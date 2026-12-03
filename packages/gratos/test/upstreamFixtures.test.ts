// A vitest port of upstream Grats v0.0.36 src/tests/test.ts (MIT): the config parser, schema and
// integration fixture suites (test/support/schemaFixtures.ts holds their shared parts). The
// transformers follow upstream closely, so the committed `.expected.md` snapshots stay the
// source of truth. effectFixtures.test.ts and fixtureWording.test.ts hold the rest of the port.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { Predicate, Schema } from "effect";
import { buildASTSchema, graphql, GraphQLSchema, isSchema, printSchema } from "graphql";
import { createCompilerHost } from "#typescript";
import { afterAll, vi } from "vitest";

import { codegen } from "../src/upstream/codegen/schemaCodegen.ts";
import { validateGratsOptions } from "../src/upstream/gratsConfig.ts";
import type { ParsedCommandLineGrats } from "../src/upstream/gratsConfig.ts";
import { buildSchemaAndDocResultWithHost } from "../src/upstream/lib.ts";
import { printEnumsModule } from "../src/upstream/printSchema.ts";
import { SEMANTIC_NON_NULL_DIRECTIVE } from "../src/upstream/publicDirectives.ts";
import { ReportableDiagnostics } from "../src/upstream/utils/DiagnosticError.ts";
import { withUpstreamWording } from "../src/effect/wording.ts";

import { defineFixtureSuite } from "./support/fixtureRunner.ts";
import { Markdown } from "./support/Markdown.ts";
import {
  cachedHost,
  configFixturesDir,
  configOverridesOf,
  err,
  FIXTURE_COMPILER_OPTIONS,
  fixturesDir,
  formatDiagnosticsWithContext,
  integrationFixturesDir,
  messageOf,
  ok,
  packageDir,
  schemaFixtureTransformer,
  ts7FixturesDir,
  tsVersionSkipReason,
  typesFile,
  UPSTREAM_LIBRARY_IMPORT,
  variantSkipReason,
} from "./support/schemaFixtures.ts";

/**
 * The integration fixtures build, write and run in a copy, a sibling of test/integrationFixtures
 * (gitignored), so their `../../../Types.js` still resolves: the TypeScript 7 and 5.9.2 runs, at
 * the same time, never write the same files. Each generated file must equal the committed one
 * byte for byte (GRATOS_UPDATE_FIXTURES=1 copies it back instead), so the committed files, which
 * vendor:verify and parity.test.ts check, stay what codegen writes.
 */
let integrationCopiesDir: string | undefined;
/** The run's copy directory, made when the first integration fixture runs (not on collection). */
const integrationCopies = (): string =>
  (integrationCopiesDir ??= mkdtempSync(join(import.meta.dirname, ".integrationFixtures-")));
afterAll(() => {
  if (integrationCopiesDir !== undefined) {
    rmSync(integrationCopiesDir, { recursive: true, force: true });
  }
});
const UPDATE_FIXTURES = process.env["GRATOS_UPDATE_FIXTURES"] === "1";

/** Fails unless `generated` (in the copy) equals `committed` byte for byte; updates it if asked. */
const expectCommitted = (generated: string, committed: string): void => {
  if (UPDATE_FIXTURES) {
    cpSync(generated, committed);
    return;
  }
  const bytes = readFileSync(generated);
  if (!existsSync(committed) || !readFileSync(committed).equals(bytes)) {
    const text = bytes.toString("utf8");
    throw new Error(`The generated ${committed} differs from the committed file.
${text}`);
  }
};

/** The modules a test integration fixture exports. */
const IntegrationServer = Schema.Struct({
  query: Schema.String,
  variables: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  schemaConfig: Schema.optional(Schema.Unknown),
});
const decodeIntegrationServer = Schema.decodeUnknownSync(IntegrationServer);
/** The generated schema.ts exports `getSchema(config?)`. */
type GetSchema = (config: unknown) => GraphQLSchema;
const isGetSchema = (value: unknown): value is GetSchema => Predicate.isFunction(value);

defineFixtureSuite({
  name: "configParserFixtures",
  fixturesDir: configFixturesDir,
  testFilePattern: /\.json$/,
  ignoreFilePattern: null,
  transformer: (code) => {
    const config: unknown = JSON.parse(code);
    const warnings: Array<string> = [];
    const warn = vi.spyOn(globalThis.console, "warn").mockImplementation((message: string) => {
      warnings.push(message);
    });
    let parsed: ParsedCommandLineGrats;
    try {
      const parsedResult = validateGratsOptions({
        options: {},
        raw: { grats: config },
        errors: [],
        fileNames: [],
      });
      if (parsedResult.kind === "ERROR") {
        return err(
          formatDiagnosticsWithContext(
            code,
            ReportableDiagnostics.fromDiagnostics(parsedResult.err),
          ),
        );
      }
      parsed = parsedResult.value;
    } catch (error) {
      return err(messageOf(error));
    } finally {
      warn.mockRestore();
    }

    const markdown = new Markdown();
    markdown.addHeader(3, "Parsed Config");
    markdown.addCodeBlock(JSON.stringify(parsed.raw.grats, null, 2), "json");
    if (warnings.length > 0) {
      markdown.addHeader(3, "Warnings");
      markdown.addCodeBlock(warnings.join("\n"), "text");
    }
    return ok(markdown);
  },
});

defineFixtureSuite({
  name: "fixtures",
  fixturesDir,
  testFilePattern: /\.ts$/,
  ignoreFilePattern: null,
  skipReason: tsVersionSkipReason,
  // Vendored snapshots quote upstream's messages: build them with upstream's wording.
  transformer: (code, fileName) =>
    withUpstreamWording(() => schemaFixtureTransformer(fixturesDir)(code, fileName)),
});

defineFixtureSuite({
  name: "ts7Fixtures",
  fixturesDir: ts7FixturesDir,
  testFilePattern: /\.ts$/,
  ignoreFilePattern: /^README\.md$/,
  skipReason: (code, fileName) => tsVersionSkipReason(code) ?? variantSkipReason(fileName),
  transformer: schemaFixtureTransformer(ts7FixturesDir),
});

defineFixtureSuite({
  name: "integrationFixtures",
  fixturesDir: integrationFixturesDir,
  testFilePattern: /index.ts$/,
  ignoreFilePattern: /(schema)|(enums).ts$/,
  transformer: async (code, fileName) => {
    const config = {
      nullableByDefault: true,
      importModuleSpecifierEnding: ".js",
      libraryImport: UPSTREAM_LIBRARY_IMPORT,
      ...configOverridesOf(code),
    };
    const committedDir = dirname(join(integrationFixturesDir, fileName));
    const filePath = join(integrationCopies(), fileName);
    cpSync(committedDir, dirname(filePath), { recursive: true });
    const schemaPath = join(dirname(filePath), "schema.ts");

    // A vendored suite: its synchronous build runs with upstream's wording (see the fixtures suite).
    const { doc } = withUpstreamWording(() => {
      const parsedOptionsResult = validateGratsOptions({
        options: {
          ...FIXTURE_COMPILER_OPTIONS,
          rootDir: packageDir,
          outDir: "dist",
          configFilePath: "tsconfig.json",
        },
        raw: { grats: config },
        errors: [],
        fileNames: [filePath, typesFile],
      });
      if (parsedOptionsResult.kind === "ERROR") {
        throw new Error(
          ReportableDiagnostics.fromDiagnostics(
            parsedOptionsResult.err,
          ).formatDiagnosticsWithContext(),
        );
      }
      const parsedOptions = parsedOptionsResult.value;
      const schemaResult = buildSchemaAndDocResultWithHost(
        parsedOptions,
        cachedHost(createCompilerHost(parsedOptions.options, true)),
      );
      if (schemaResult.kind === "ERROR") {
        throw new Error(
          ReportableDiagnostics.fromDiagnostics(schemaResult.err).formatDiagnosticsWithContext(),
        );
      }
      const { schema, doc, resolvers } = schemaResult.value;

      writeFileSync(schemaPath, codegen(schema, resolvers, parsedOptions.raw.grats, schemaPath));
      expectCommitted(schemaPath, join(committedDir, "schema.ts"));
      const enumsFile = parsedOptions.raw.grats.tsClientEnums;
      if (enumsFile !== null) {
        const enumsPath = join(dirname(filePath), enumsFile);
        writeFileSync(enumsPath, printEnumsModule(schema, parsedOptions.raw.grats, enumsPath));
        expectCommitted(enumsPath, join(committedDir, enumsFile));
      }
      return { doc };
    });

    const server = decodeIntegrationServer(await import(filePath));
    const schemaModule: unknown = await import(schemaPath);
    if (!Predicate.hasProperty(schemaModule, "getSchema") || !isGetSchema(schemaModule.getSchema)) {
      throw new Error(`Expected \`${schemaPath}\` to export getSchema()`);
    }
    const actualSchema: unknown = schemaModule.getSchema(server.schemaConfig);
    if (!isSchema(actualSchema)) {
      throw new Error(`\`${schemaPath}\` getSchema() did not return a GraphQLSchema`);
    }
    const schemaDiff = compareSchemas(actualSchema, buildASTSchema(doc));
    if (schemaDiff !== null) {
      throw new Error(`The codegen schema does not match the SDL schema.\n${schemaDiff}`);
    }

    const data = await graphql({
      schema: actualSchema,
      source: server.query,
      variableValues: server.variables,
    });
    const markdown = new Markdown();
    markdown.addHeader(3, "Query Result");
    markdown.addCodeBlock(JSON.stringify(data, null, 2), "json");
    return ok(markdown);
  },
});

const printSDLWithoutSemanticNonNull = (schema: GraphQLSchema): string =>
  printSchema(
    new GraphQLSchema({
      ...schema.toConfig(),
      directives: schema
        .getDirectives()
        .filter((directive) => directive.name !== SEMANTIC_NON_NULL_DIRECTIVE),
    }),
  );

/** Returns null if the schemas print the same, otherwise a diff. */
const compareSchemas = (actual: GraphQLSchema, expected: GraphQLSchema): string | null => {
  const actualSDL = printSDLWithoutSemanticNonNull(actual);
  const expectedSDL = printSDLWithoutSemanticNonNull(expected);
  return actualSDL === expectedSDL
    ? null
    : `--- SDL schema\n${expectedSDL}\n--- codegen schema\n${actualSDL}`;
};
