// gratos-server: the GraphQL server core and its plugins (docs/plan.html M4a, M4b). The core
// never imports `effect`; the Effect layer is the separate `gratos-server/effect` entry
// (M5, src/effect/index.ts).
export { CLIENT_CLOSED_REQUEST, createServer } from "./core/server.ts";
export { mutationOf, signalOf, startOf } from "./core/requestState.ts";
export { cancelled, gqlError, httpStatusOf, isCancelled } from "./core/errors.ts";
export {
  APPLICATION_JSON,
  GRAPHQL_RESPONSE_JSON,
  INCREMENTAL_SPEC,
  INCREMENTAL_SPEC_RELAY,
  MULTIPART_MIXED,
  TEXT_EVENT_STREAM,
} from "./core/http.ts";
export { isIncrementalPayload, mapPayloadErrors, payloadErrors } from "./core/payload.ts";
export type {
  BaseServerOptions,
  ContextFactory,
  ContextInput,
  ContextServerOptions,
  DrainOptions,
  ExecuteInput,
  JsonObject,
  JsonValue,
  Logger,
  MutationState,
  NoContextServerOptions,
  Params,
  Phase,
  PhaseName,
  Plugin,
  PromiseOrValue,
  ReadySchema,
  Server,
  ServerControl,
  ServerInit,
  ServerOptions,
} from "./core/types.ts";

export type {
  GqlInfo,
  GqlScalar,
  GqlSelection,
  GratosDirective,
  GratosField,
  GratosResolver,
  GratosSchema,
} from "./engine/gratosSchema.ts";
export { GqlError } from "./engine/errors.ts";
export type { GqlErrorOptions } from "./engine/errors.ts";
export type { GqlResult, GqlResultError, IncrementalPayload } from "./engine/result.ts";
export { apq, sha256Hex } from "./plugins/apq.ts";
export { NoIncrementalMutationsRule } from "./engine/rules.ts";
export { incremental, withIncrementalDirectives } from "./plugins/incremental.ts";
export type { IncrementalOptions } from "./plugins/incremental.ts";
export type { ApqOptions, ApqStore } from "./plugins/apq.ts";
export { isUnexpectedError, maskErrors } from "./plugins/maskErrors.ts";
export type { MaskErrorsOptions } from "./plugins/maskErrors.ts";
export { selectionDepth } from "./engine/depth.ts";
export { deferredCount } from "./engine/expanded.ts";
export { maxDepth } from "./plugins/maxDepth.ts";
export { readOnly } from "./plugins/readOnly.ts";
export { reportErrors } from "./plugins/reportErrors.ts";
export { serverTiming } from "./plugins/serverTiming.ts";
export { trustedDocuments } from "./plugins/trustedDocuments.ts";
export type { TrustedDocumentsOptions } from "./plugins/trustedDocuments.ts";
