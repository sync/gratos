// The site's traces (docs/plan.html D8, "Traces"): Effect's own OTLP exporter
// (effect/observability), as F6 wires it in examples/orders, switched on by
// OTEL_EXPORTER_OTLP_ENDPOINT, the base URL of an OTLP/HTTP collector (https://api.honeycomb.io in
// production, a Railway variable). Each request's trace then goes to <endpoint>/v1/traces as
// JSON, under the service name `gratos-docs`, with the headers of OTEL_EXPORTER_OTLP_HEADERS
// (`x-honeycomb-team=<key>`, OpenTelemetry's `key=value,key=value` format, values
// percent-decoded). The headers are read as a secret, and never logged:
//
// - each entry's name must be an HTTP token and its decoded value a valid header value (no line
//   break, no NUL), checked before the exporter is made: a malformed entry is reported by its
//   position, never echoed, and the site runs without the exporter (Fetch would otherwise throw
//   on the value, and its error, which quotes it, would reach the exporter's warning);
// - the exporter's transport errors are scrubbed before it logs them: no cause, no description
//   and no headers, only the method and URL (sanitizedClient);
// - with headers, the endpoint must be https: over plain http they would travel in the clear, so
//   the site logs why and runs without the exporter. Plain http without headers (a local
//   collector) is allowed.
//
// Without the endpoint (dev, CI, the preview) this layer is empty and the exporter is never
// loaded: its modules are imported only once the variable is set, so a production start without
// it pays nothing (test/production.test.ts).
import { Config, Effect, Layer, Option, Redacted } from "effect";
import type { Duration } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpMethod } from "effect/http";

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

/** An HTTP header name: a token (RFC 9110). */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** An HTTP header value (RFC 9110 field-value): no control character but a tab. */
const FIELD_VALUE = /^[\t\u0020-\u007E\u0080-\u00FF]*$/;

/**
 * OTEL_EXPORTER_OTLP_HEADERS as a header record: `key=value` entries, comma separated, each
 * trimmed, the value percent-decoded (the OpenTelemetry exporter specification). Each name must be
 * a header name and each decoded value a header value; an entry that is not is refused by its
 * position.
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
    if (!TOKEN.test(key)) {
      throw new InvalidOtlpHeaders(
        `OTEL_EXPORTER_OTLP_HEADERS: the name of entry ${index + 1} is not a valid header name.`,
      );
    }
    if (!FIELD_VALUE.test(value)) {
      throw new InvalidOtlpHeaders(
        `OTEL_EXPORTER_OTLP_HEADERS: the value of entry ${index + 1} is not a valid header value.`,
      );
    }
    headers.push([key.toLowerCase(), value]);
  }
  return headers;
};

/** The headers, or the message of the entry that does not parse (by position, never its value). */
const parseHeaders = (text: string): OtlpHeaders | string => {
  try {
    return parseOtlpHeaders(text);
  } catch (error) {
    // parseOtlpHeaders throws only InvalidOtlpHeaders, whose message never holds the value.
    return Error.isError(error) ? error.message : "OTEL_EXPORTER_OTLP_HEADERS does not parse.";
  }
};

/**
 * `error` without what may hold a header value: its cause (Fetch's TypeError quotes the value it
 * refused), its description and its request's headers. The reason keeps its kind, its request's
 * method and URL, and its response, so the exporter still retries what is transient.
 */
const scrub = (error: HttpClientError.HttpClientError): HttpClientError.HttpClientError => {
  const { reason } = error;
  const { method, url } = reason.request;
  // The exporter only posts.
  const request = HttpClientRequest.make(HttpMethod.isHttpMethod(method) ? method : "POST")(url);
  const description = "details withheld: they may hold a header value";
  switch (reason._tag) {
    case "TransportError":
      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request, description }),
      });
    case "EncodeError":
      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.EncodeError({ request, description }),
      });
    case "InvalidUrlError":
      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.InvalidUrlError({ request, description }),
      });
    case "StatusCodeError":
      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.StatusCodeError({
          request,
          response: reason.response,
          description,
        }),
      });
    case "DecodeError":
      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.DecodeError({
          request,
          response: reason.response,
          description,
        }),
      });
    case "EmptyBodyError":
      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.EmptyBodyError({
          request,
          response: reason.response,
          description,
        }),
      });
  }
};

/** The HttpClient the exporter posts through: the given one, its errors scrubbed (see scrub). */
const sanitizedClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    return HttpClient.transform(client, (response) => Effect.mapError(response, scrub));
  }),
);

/**
 * The OTLP tracer when OTEL_EXPORTER_OTLP_ENDPOINT is set, otherwise nothing; nothing either when
 * OTEL_EXPORTER_OTLP_HEADERS is malformed, which is logged by the entry's position, or set with an
 * endpoint that is not https. The host provides it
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
      let headers: OtlpHeaders = [];
      if (Option.isSome(secret)) {
        const parsed = parseHeaders(Redacted.value(secret.value));
        if (typeof parsed === "string") {
          yield* Effect.logError(`${parsed} Traces are not exported.`);
          return Layer.empty;
        }
        headers = parsed;
      }
      // Headers carry the collector's key: never over plain http (a local collector without
      // headers may use it).
      if (headers.length > 0 && endpoint.value.protocol !== "https:") {
        yield* Effect.logError(
          "OTEL_EXPORTER_OTLP_ENDPOINT is not https while OTEL_EXPORTER_OTLP_HEADERS is set: the headers would be sent in the clear. Traces are not exported.",
        );
        return Layer.empty;
      }
      const { OtlpSerialization, OtlpTracer } = yield* Effect.promise(
        () => import("effect/observability"),
      );
      return OtlpTracer.layer({
        url: tracesUrl(endpoint.value),
        headers,
        resource: { serviceName: SERVICE_NAME },
        exportInterval: options.exportInterval,
        shutdownTimeout: options.shutdownTimeout,
      }).pipe(Layer.provide([OtlpSerialization.layerJson, sanitizedClient]));
    }).pipe(Effect.orDie),
  );
