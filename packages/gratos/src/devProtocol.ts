// The messages between `gratos dev` (src/devSupervisor.ts) and the app it runs (src/devServe.ts,
// src/devHooks.ts), over Node's IPC channel (docs/plan.html "Faster everywhere", S8).
//
//   app → supervisor: ready              serveDev listens for generations
//   supervisor → app: generation N       the schema files N needs are written, or why not
//   app → supervisor: applied N          N's handler (or its GRATOS_ERROR answer) is serving
//   app → supervisor: loaded [files]     files the app loaded without a version (src/devHooks.ts)
//
// This module imports nothing: both sides load it, and the app side must never reach TypeScript.

/** A GratosDevError's fields, as they cross the IPC channel. */
export interface DevErrorPayload {
  readonly message: string;
  readonly diagnostics: ReadonlyArray<{
    readonly message: string;
    readonly file?: string;
    readonly line?: number;
    readonly column?: number;
  }>;
  readonly formatted: string;
}

export type SupervisorMessage = {
  readonly type: "gratos-dev:generation";
  readonly generation: number;
  /** Absent when the schema built; otherwise every request answers it until the next save. */
  readonly error?: DevErrorPayload;
};

export type AppMessage =
  | { readonly type: "gratos-dev:ready" }
  | { readonly type: "gratos-dev:applied"; readonly generation: number }
  | { readonly type: "gratos-dev:loaded"; readonly files: ReadonlyArray<string> };

/** The query parameter that gives a module its generation. */
export const GENERATION_PARAM = "gratos-dev";

/** Environment the supervisor gives the app: the reload root (a real path) and the extensions. */
export const ROOT_ENV = "GRATOS_DEV_ROOT";
export const EXTENSIONS_ENV = "GRATOS_DEV_EXTENSIONS";

/** A message's `type`, if it is an object that has one. */
const typeOf = (value: unknown): string | undefined =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
    ? value.type
    : undefined;

export const isSupervisorMessage = (value: unknown): value is SupervisorMessage =>
  typeOf(value) === "gratos-dev:generation" &&
  typeof value === "object" &&
  value !== null &&
  "generation" in value &&
  typeof value.generation === "number";

export const isAppMessage = (value: unknown): value is AppMessage => {
  const type = typeOf(value);
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    type === "gratos-dev:ready" ||
    (type === "gratos-dev:applied" &&
      "generation" in value &&
      typeof value.generation === "number") ||
    (type === "gratos-dev:loaded" &&
      "files" in value &&
      Array.isArray(value.files) &&
      value.files.every((file) => typeof file === "string"))
  );
};
