// The dev loop's errors on the compiler's side (docs/plan.html M6 and "Faster everywhere", S8):
// a build failure as the GratosDevError a server answers every request with. It reads
// diagnostics through the TypeScript facade, so only the compiler's processes load it: the boot
// step (src/dev.ts, lazily) and `gratos dev` (src/devSupervisor.ts), never the app under it.
import { relative } from "node:path";

import * as Cause from "effect/Cause";

import { GratosDevError } from "./devApi.ts";
import type { DevDiagnostic } from "./devApi.ts";
import type { GratsError } from "./generate.ts";
import { diagnosticPosition, flattenDiagnosticMessageText } from "./ts/diagnostics.ts";

/** The models do not build: their diagnostics, as a server answers them. */
export const devError = (error: GratsError): GratosDevError => {
  if (error._tag !== "DiagnosticsError") {
    return new GratosDevError({
      message: error.message,
      diagnostics: [{ message: error.message }],
      formatted: error.message,
    });
  }
  const diagnostics = error.diagnostics.map((diagnostic): DevDiagnostic => {
    const message = flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    if (diagnostic.file === undefined) {
      return { message };
    }
    return {
      message,
      file: relative(process.cwd(), diagnostic.file.fileName),
      ...diagnosticPosition(diagnostic.file, diagnostic.start ?? 0),
    };
  });
  const [first] = diagnostics;
  const more = diagnostics.length > 1 ? ` (and ${diagnostics.length - 1} more)` : "";
  return new GratosDevError({
    message: `Gratos could not build the schema: ${first?.message ?? "unknown error"}${more}`,
    diagnostics,
    formatted: error.formatted,
  });
};

/** A defect while building: reported, never thrown, so a server still starts. */
export const unexpectedError = (cause: Cause.Cause<never>): GratosDevError => {
  const formatted = Cause.pretty(cause);
  return new GratosDevError({
    message: "Gratos failed unexpectedly while building the schema.",
    diagnostics: [{ message: formatted }],
    formatted,
  });
};
