// The site's traces (docs/plan.html D8, "Traces"): Effect's own OTLP exporter
// (effect/observability), as F6 wires it in examples/orders, switched on by
// OTEL_EXPORTER_OTLP_ENDPOINT, the base URL of an OTLP/HTTP collector (https://api.honeycomb.io in
// production, a Railway variable). Each request's trace then goes to <endpoint>/v1/traces as
// JSON, under the service name `gratos-docs`, with the headers of OTEL_EXPORTER_OTLP_HEADERS
// (`x-honeycomb-team=<key>`, OpenTelemetry's `key=value,key=value` format, values
// percent-decoded). The headers are read as a secret: they are never logged, and a malformed
// entry is refused by its position, never echoed.
//
// Without the endpoint (dev, CI, the preview) this layer is empty and the exporter is never
// loaded: its modules are imported only once the variable is set, so a production start without
// it pays nothing (test/production.test.ts).
import { Config, Effect, Layer, Option, Redacted } from "effect";
import type { Duration } from "effect";
import type { HttpClient } from "effect/http";

/** The service name every span is exported under. */
export const SERVICE_NAME = "gratos-docs";

export interface TracingOptions {
  /** How often buffered spans are posted (default 5 s; `Duration.infinity`: only at shutdown). */
  readonly exportInterval?: Duration.Input | undefined;
  /** How long shutdown waits for the last export (default 3 s). */
  readonly shutdownTimeout?: Duration.Input | undefined;
}

/** `<endpoint>/v1/traces`, the OTLP/HTTP path, as OpenTelemetry's own exporters build it. */
export const tracesUrl = (endpoint: URL): string => {
  const url = new URL(endpoint);
  url.pathname = `${url.pathname.replace(/\/$/, "")}/v1/traces`;
  return url.href;
};

/** A header list that does not parse. Its message names the entry by position, never by value. */
export class InvalidOtlpHeaders extends Error {
  override readonly name = "InvalidOtlpHeaders";
}

/** The exporter's extra request headers: each lower-cased name with its value. */
export type OtlpHeaders = ReadonlyArray<readonly [name: string, value: string]>;

/**
 * OTEL_EXPORTER_OTLP_HEADERS as a header record: `key=value` entries, comma separated, each
 * trimmed, the value percent-decoded (the OpenTelemetry exporter specification).
 */
export const parseOtlpHeaders = (text: string): OtlpHeaders => {
  const headers: Array<readonly [name: string, value: string]> = [];
  for (const [index, entry] of text.split(",").entries()) {
    if (entry.trim() === "") {
      continue;
    }
    const equals = entry.indexOf("=");
    const key = equals === -1 ? "" : entry.slice(0, equals).trim();
    if (key === "") {
      throw new InvalidOtlpHeaders(
        `OTEL_EXPORTER_OTLP_HEADERS: entry ${index + 1} is not key=value.`,
      );
    }
    let value: string;
    try {
      value = decodeURIComponent(entry.slice(equals + 1).trim());
    } catch {
      throw new InvalidOtlpHeaders(
        `OTEL_EXPORTER_OTLP_HEADERS: the value of entry ${index + 1} is not percent-encoded.`,
      );
    }
    headers.push([key.toLowerCase(), value]);
  }
  return headers;
};

/**
 * The OTLP tracer when OTEL_EXPORTER_OTLP_ENDPOINT is set, otherwise nothing. The host provides it
 * with the services, so the last export runs after the drain; it posts through the HttpClient it
 * is given (`FetchHttpClient.layer` in src/host.ts).
 */
export const tracingLayer = (
  options: TracingOptions = {},
): Layer.Layer<never, never, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const endpoint = yield* Config.option(Config.URL("OTEL_EXPORTER_OTLP_ENDPOINT"));
      if (Option.isNone(endpoint)) {
        return Layer.empty;
      }
      const secret = yield* Config.option(Config.Redacted("OTEL_EXPORTER_OTLP_HEADERS"));
      const headers = Option.isNone(secret)
        ? []
        : yield* Effect.try({
            try: () => parseOtlpHeaders(Redacted.value(secret.value)),
            // InvalidOtlpHeaders, whose message never holds the value.
            catch: (error) => error,
          });
      const { OtlpSerialization, OtlpTracer } = yield* Effect.promise(
        () => import("effect/observability"),
      );
      return OtlpTracer.layer({
        url: tracesUrl(endpoint.value),
        headers,
        resource: { serviceName: SERVICE_NAME },
        exportInterval: options.exportInterval,
        shutdownTimeout: options.shutdownTimeout,
      }).pipe(Layer.provide(OtlpSerialization.layerJson));
    }).pipe(Effect.orDie),
  );
