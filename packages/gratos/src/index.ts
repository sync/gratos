// Public entry of gratos. Models import the schema's types from here (`Int`, `Float`, `ID`,
// `GqlInfo`, `GqlScalar`), and generated schemas import `GratosSchema` and `GqlScalar` (the
// `libraryImport` config option). The `gratos` CLI is src/cli.ts, on the Effect shell in
// src/generate.ts.
export type {
  Float,
  GqlInfo,
  GqlScalar,
  GqlSelection,
  GratosDirective,
  GratosField,
  GratosResolver,
  GratosSchema,
  ID,
  Int,
} from "./compiler/Types.ts";

/** Name of this package. */
export const packageName = "gratos";
