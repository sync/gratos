// The Gratos config, decoded with Schema (docs/plan.html M2/M3). The CLI reads the root tsconfig
// itself (TypeScript 7's config parser drops unknown keys) and takes the top-level `gratos` key
// of that file only, with no `extends` merging, as TypeScript 5's `raw` did. A `grats` key, the
// name before 0.4.0 (docs/plan.html, "Gratos names"), is an error that says to rename it.
import { parse as parseJsonc, printParseErrorCode } from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import type { ParsedCommandLine } from "#typescript";
import { configWarnings, defaults } from "./configSpec.ts";

/** A string, or an array of lines (upstream's `longString`). */
const LongString = Schema.Union([Schema.String, Schema.Array(Schema.String)]);

/** The `gratos` key as written: every option optional, no unknown option. */
export const GratsConfigInput = Schema.Struct({
  graphqlSchema: Schema.optionalKey(Schema.String),
  tsSchema: Schema.optionalKey(Schema.String),
  tsClientEnums: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nullableByDefault: Schema.optionalKey(Schema.Boolean),
  strictSemanticNullability: Schema.optionalKey(Schema.Boolean),
  reportTypeScriptTypeErrors: Schema.optionalKey(Schema.Boolean),
  schemaHeader: Schema.optionalKey(Schema.NullOr(LongString)),
  tsSchemaHeader: Schema.optionalKey(Schema.NullOr(LongString)),
  tsClientEnumsHeader: Schema.optionalKey(Schema.NullOr(LongString)),
  importModuleSpecifierEnding: Schema.optionalKey(Schema.String),
  EXPERIMENTAL__emitMetadata: Schema.optionalKey(Schema.Boolean),
  EXPERIMENTAL__emitResolverMap: Schema.optionalKey(Schema.Boolean),
  libraryImport: Schema.optionalKey(Schema.String),
});

/** The parsed config, after defaults: upstream's GratsConfig type. */
export const GratsConfigSchema = Schema.Struct({
  graphqlSchema: Schema.String,
  tsSchema: Schema.String,
  tsClientEnums: Schema.NullOr(Schema.String),
  nullableByDefault: Schema.Boolean,
  strictSemanticNullability: Schema.Boolean,
  reportTypeScriptTypeErrors: Schema.Boolean,
  schemaHeader: Schema.NullOr(Schema.String),
  tsSchemaHeader: Schema.NullOr(Schema.String),
  tsClientEnumsHeader: Schema.NullOr(Schema.String),
  importModuleSpecifierEnding: Schema.String,
  EXPERIMENTAL__emitMetadata: Schema.Boolean,
  EXPERIMENTAL__emitResolverMap: Schema.Boolean,
  libraryImport: Schema.String,
});

export type GratsConfig = typeof GratsConfigSchema.Type;
export type ParsedCommandLineGrats = Omit<ParsedCommandLine, "raw" | "program"> & {
  raw: { grats: GratsConfig };
};

/** The tsconfig as far as Gratos reads it: only the `gratos` key. */
const Tsconfig = Schema.Struct({ gratos: Schema.optionalKey(Schema.Unknown) });

/** The problem a tsconfig with a `grats` key gets: the key Gratos read before 0.4.0. */
const RENAMED_KEY_PROBLEM =
  "its `grats` key is no longer read: rename it to `gratos` (Gratos 0.4.0 renamed the key)";

export const DEFAULT_GRATS_CONFIG = Schema.decodeUnknownSync(GratsConfigSchema)(defaults, {
  onExcessProperty: "error",
});

const joinLines = (value: string | ReadonlyArray<string> | null): string | null =>
  value === null || typeof value === "string" ? value : value.join("\n");

export interface DecodedConfig {
  readonly config: GratsConfig;
  /** Upstream's warnings for experimental options, as Gratos words them. */
  readonly warnings: ReadonlyArray<string>;
}

/** Why a tsconfig's text cannot be read as Gratos config. */
export type ConfigProblem = string;

const describeParseErrors = (text: string, errors: ReadonlyArray<ParseError>): string =>
  errors
    .map((error) => {
      const before = text.slice(0, error.offset).split("\n");
      const line = before.length;
      const column = (before.at(-1)?.length ?? 0) + 1;
      return `${printParseErrorCode(error.error)} at ${line}:${column}`;
    })
    .join(", ");

/** Decode the top-level gratos key from JSON with comments and trailing commas. */
export const decodeGratsConfig = (text: string): Result.Result<DecodedConfig, ConfigProblem> => {
  const errors: Array<ParseError> = [];
  const raw: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    return Result.fail(`it is not valid JSON with comments (${describeParseErrors(text, errors)})`);
  }
  const tsconfig = Schema.decodeUnknownResult(Tsconfig)(raw);
  if (Result.isFailure(tsconfig)) {
    return Result.fail(`it must be a JSON object\n${tsconfig.failure.message}`);
  }
  // The tsconfig's own property, whatever its value (null included), alone or beside `gratos`.
  if (typeof raw === "object" && raw !== null && Object.hasOwn(raw, "grats")) {
    return Result.fail(RENAMED_KEY_PROBLEM);
  }
  const input = Schema.decodeResult(GratsConfigInput)(tsconfig.success.gratos ?? {}, {
    onExcessProperty: "error",
  });
  if (Result.isFailure(input)) {
    return Result.fail(`its \`gratos\` config is invalid\n${input.failure.message}`);
  }
  const given = input.success;
  const config: GratsConfig = {
    ...DEFAULT_GRATS_CONFIG,
    ...given,
    schemaHeader:
      given.schemaHeader === undefined
        ? DEFAULT_GRATS_CONFIG.schemaHeader
        : joinLines(given.schemaHeader),
    tsSchemaHeader:
      given.tsSchemaHeader === undefined
        ? DEFAULT_GRATS_CONFIG.tsSchemaHeader
        : joinLines(given.tsSchemaHeader),
    tsClientEnumsHeader:
      given.tsClientEnumsHeader === undefined
        ? DEFAULT_GRATS_CONFIG.tsClientEnumsHeader
        : joinLines(given.tsClientEnumsHeader),
  };
  return Result.succeed({ config, warnings: configWarnings(Object.keys(given)) });
};
