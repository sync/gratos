// Fast path for decoding valid `gratos` configs directly from `configSpec.ts` without loading
// `effect/Schema`. On any parse error, invalid value, unknown key, `grats` key, non-standard
// prototype (such as `"__proto__"`), or anything unexpected, falls back by lazy-importing
// `./config.ts` (`decodeGratsConfig`) so error messages, error ordering, and Schema semantics are
// byte-for-byte identical.
import { parse as parseJsonc } from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { Json } from "effect/Schema";

import type { ConfigProblem, DecodedConfig, GratsConfig } from "./config.ts";
import { configWarnings, defaults, entries, options } from "./configSpec.ts";

/** Plain JSON object with standard `Object.prototype` (rejects arrays and `"__proto__"` mutation). */
const isStandardPlainObject = (value: unknown): value is Record<string, Json> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

/** Every key must have its normalized value, including defaults and joined headers. */
function isConfig(values: Record<string, Json>): values is GratsConfig {
  return entries.every(([key, option]) => {
    const value = values[key];
    return value === null
      ? option.nullable
      : typeof value === (option.kind === "boolean" ? "boolean" : "string");
  });
}

/**
 * Decodes valid `gratos` configs using `options` directly. Returns `undefined`
 * on any parse error or invalid/unexpected input so the caller delegates to Schema (`./config.ts`).
 */
export const tryDecodeGratsConfigFast = (text: string): DecodedConfig | undefined => {
  const errors: Array<ParseError> = [];
  const raw: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0 || !isStandardPlainObject(raw)) {
    return undefined;
  }
  if (Object.hasOwn(raw, "grats")) {
    return undefined;
  }
  const given: unknown = Object.getOwnPropertyDescriptor(raw, "gratos")?.value ?? {};
  if (!isStandardPlainObject(given)) {
    return undefined;
  }

  const givenKeys = Object.keys(given);
  if (givenKeys.some((key) => !Object.hasOwn(options, key))) {
    return undefined;
  }
  const config = { ...defaults, ...given };
  for (const [key, option] of entries) {
    const value = config[key];
    if (
      option.kind === "longString" &&
      Array.isArray(value) &&
      value.every((item) => typeof item === "string")
    ) {
      config[key] = value.join("\n");
    }
  }
  return isConfig(config) ? { config, warnings: configWarnings(givenKeys) } : undefined;
};

/**
 * Decodes a tsconfig's `gratos` key via the spec-driven fast path for valid configs, falling back
 * to `./config.ts` (`decodeGratsConfig`) on any failure so diagnostics are Schema-identical.
 */
export const decodeGratsConfigFast = (
  text: string,
): Effect.Effect<Result.Result<DecodedConfig, ConfigProblem>> => {
  const fast = tryDecodeGratsConfigFast(text);
  if (fast !== undefined) {
    return Effect.succeed(Result.succeed(fast));
  }
  return Effect.promise(() => import("./config.ts")).pipe(
    Effect.map((mod) => mod.decodeGratsConfig(text)),
  );
};
