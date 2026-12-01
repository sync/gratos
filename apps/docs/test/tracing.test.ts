// The site's traces (docs/plan.html D8, "Traces"; src/tracing.ts), exported for real: the host's
// routes over the production build, with the OTLP tracer the host uses, posting through an
// in-memory HttpClient that records each export and answers it with 400 (a status the exporter
// never retries). One document request's trace holds its HTTP span, the SSR render, the loader's
// in-process query and the resolvers, under one trace id, sent with the service name gratos-docs
// and the OTEL_EXPORTER_OTLP_HEADERS headers. Without the endpoint, nothing is exported.
import { Cause, ConfigProvider, Duration, Effect, Layer, Logger, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { afterEach, describe, expect, it } from "vitest";

import { parseOtlpHeaders, tracingLayer } from "../src/tracing.ts";
import { serve } from "./support/serve.ts";
import type { Served } from "./support/serve.ts";

interface Export {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The body's text (OTLP/JSON). */
  readonly body: string | undefined;
}

const opened: Array<Served> = [];

afterEach(async () => {
  for (const served of opened.splice(0)) {
    await served.close();
  }
});

/** An HttpClient that records each request and answers it with 400, at once. */
const recordingClient = () => {
  const exports: Array<Export> = [];
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      exports.push({
        url: url.href,
        headers: { ...request.headers },
        body:
          request.body._tag === "Uint8Array"
            ? new TextDecoder().decode(request.body.body)
            : undefined,
      });
      return HttpClientResponse.fromWeb(request, new Response("no", { status: 400 }));
    }),
  );
  return { exports, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

/**
 * A Fetch-backed HttpClient, as the host's (FetchHttpClient.layer), whose fetch builds the Web
 * Request (so Fetch's own header checks run, and throw as fetch() would) and answers 400.
 */
const fetchClient = () => {
  const exports: Array<Export> = [];
  const layer = FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, async (input, init) => {
        const request = new Request(input, init);
        exports.push({
          url: request.url,
          headers: Object.fromEntries(request.headers),
          body: await request.text(),
        });
        return new Response("no", { status: 400 });
      }),
    ),
  );
  return { exports, layer };
};

/** An HttpClient whose every request fails in transport, with a cause that holds `secret`. */
const failingClient = (secret: string) => {
  const exports: Array<Export> = [];
  const client = HttpClient.make((request, url) =>
    Effect.suspend(() => {
      exports.push({ url: url.href, headers: { ...request.headers }, body: undefined });
      return Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            request,
            cause: new TypeError(`fetch failed for ${secret}`),
          }),
        }),
      );
    }),
  );
  return { exports, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

/**
 * The site served with the host's tracer, reading `env` instead of the process's environment, and
 * posting through `client` (default: recordingClient), waiting at most `shutdownTimeout` for the
 * last export. Each log line is recorded as a logger that
 * prints it would: its message, then its cause, pretty-printed.
 */
const serveTraced = async (
  env: Record<string, string>,
  client: {
    readonly exports: Array<Export>;
    readonly layer: Layer.Layer<HttpClient.HttpClient>;
  } = recordingClient(),
  shutdownTimeout: Duration.Input = "1 second",
) => {
  const logged: Array<string> = [];
  const tracing = tracingLayer({ exportInterval: Duration.infinity, shutdownTimeout }).pipe(
    Layer.provide(client.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    Layer.provide(
      Logger.layer([
        Logger.make(({ message, cause }) => {
          logged.push(`${JSON.stringify(message)}\n${Cause.pretty(cause)}`);
        }),
      ]),
    ),
  );
  const served = await serve({ tracing });
  opened.push(served);
  return { served, exports: client.exports, logged };
};

const Value = Schema.Struct({ stringValue: Schema.optional(Schema.String) });

/** The parts of an OTLP/JSON traces body these tests read. */
const TracesBody = Schema.fromJsonString(
  Schema.Struct({
    resourceSpans: Schema.Array(
      Schema.Struct({
        resource: Schema.Struct({
          attributes: Schema.Array(Schema.Struct({ key: Schema.String, value: Value })),
        }),
        scopeSpans: Schema.Array(
          Schema.Struct({
            spans: Schema.Array(
              Schema.Struct({
                name: Schema.String,
                traceId: Schema.String,
                spanId: Schema.String,
                parentSpanId: Schema.optional(Schema.String),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);

const decode = (body: string | undefined) => Schema.decodeUnknownSync(TracesBody)(body);

describe("the host's OTLP tracer", () => {
  it("exports one trace per document request: the HTTP span, the SSR render, the in-process query and the resolvers", async () => {
    const secret = "test-key-not-a-real-one";
    const { served, exports, logged } = await serveTraced({
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.test",
      OTEL_EXPORTER_OTLP_HEADERS: `x-honeycomb-team=${secret}`,
    });
    const response = await fetch(`${served.origin}/docs/relay`);
    expect(response.status).toBe(200);
    await response.text();
    // Nothing is exported while the server runs: periodic exports are off.
    expect(exports).toEqual([]);
    await served.close();

    // The shutdown flush, to <endpoint>/v1/traces, with the configured header.
    expect(exports.map((posted) => posted.url)).toEqual(["https://collector.test/v1/traces"]);
    expect(exports[0]?.headers["x-honeycomb-team"]).toBe(secret);
    // The key is never logged.
    expect(logged.join("\n")).not.toContain(secret);

    const body = decode(exports[0]?.body);
    const resource = body.resourceSpans[0]?.resource.attributes ?? [];
    expect(resource.find((attribute) => attribute.key === "service.name")?.value.stringValue).toBe(
      "gratos-docs",
    );
    const spans = body.resourceSpans.flatMap((entry) =>
      entry.scopeSpans.flatMap((scope) => scope.spans),
    );
    const byName = (name: string) => spans.filter((span) => span.name === name);
    const [http] = byName("GET");
    const [render] = byName("ssr.render");
    const [query] = byName("graphql pageQuery");
    const resolvers = spans.filter((span) => span.name.startsWith("resolve "));
    expect(http).toBeDefined();
    expect(render?.parentSpanId).toBe(http?.spanId);
    expect(query?.parentSpanId).toBe(render?.spanId);
    expect(resolvers.length).toBeGreaterThan(0);
    // One trace id for the request: every span of the export belongs to it.
    expect(new Set(spans.map((span) => span.traceId))).toEqual(new Set([http?.traceId]));
    // Each resolver hangs below the query.
    const ids = new Map(spans.map((span) => [span.spanId, span]));
    for (const resolver of resolvers) {
      let parent = resolver.parentSpanId;
      while (parent !== undefined && parent !== query?.spanId) {
        parent = ids.get(parent)?.parentSpanId;
      }
      expect(parent, resolver.name).toBe(query?.spanId);
    }
  });

  it("exports nothing without OTEL_EXPORTER_OTLP_ENDPOINT", async () => {
    const { served, exports } = await serveTraced({});
    const response = await fetch(`${served.origin}/docs/relay`);
    await response.text();
    await served.close();
    expect(exports).toEqual([]);
  });
});

describe("the tracer's secrets", () => {
  const secret = "synthetic-key-0123456789";
  // A failing export is retried three times, a second apart, before the exporter logs it.
  const retried = "10 seconds";

  it("refuses a header whose decoded value holds a line break, by its position: no exporter, and the key never logged", async () => {
    const client = fetchClient();
    const { served, exports, logged } = await serveTraced(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.test",
        OTEL_EXPORTER_OTLP_HEADERS: `a=1,x-honeycomb-team=${secret}%0Aextra`,
      },
      client,
      retried,
    );
    // The site still serves.
    const response = await fetch(`${served.origin}/docs/relay`);
    expect(response.status).toBe(200);
    await response.text();
    await served.close();
    expect(exports).toEqual([]);
    expect(logged.join("\n")).toContain(
      "OTEL_EXPORTER_OTLP_HEADERS: the value of entry 2 is not a valid header value",
    );
    for (const line of logged) {
      expect(line).not.toContain(secret);
    }
  });

  it("refuses headers over plain http: no exporter, and the key never logged", async () => {
    const client = recordingClient();
    const { served, exports, logged } = await serveTraced(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector.test",
        OTEL_EXPORTER_OTLP_HEADERS: `x-honeycomb-team=${secret}`,
      },
      client,
    );
    const response = await fetch(`${served.origin}/docs/relay`);
    expect(response.status).toBe(200);
    await response.text();
    await served.close();
    expect(exports).toEqual([]);
    expect(logged.join("\n")).toContain(
      "OTEL_EXPORTER_OTLP_ENDPOINT is not https while OTEL_EXPORTER_OTLP_HEADERS is set",
    );
    for (const line of logged) {
      expect(line).not.toContain(secret);
    }
  });

  it("exports over plain http without headers (a local collector)", async () => {
    const { served, exports } = await serveTraced({
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318",
    });
    const response = await fetch(`${served.origin}/docs/relay`);
    await response.text();
    await served.close();
    expect(exports.map((posted) => posted.url)).toEqual(["http://127.0.0.1:4318/v1/traces"]);
  });

  it("never logs a header value through a transport error", async () => {
    const client = failingClient(secret);
    const { served, exports, logged } = await serveTraced(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.test",
        OTEL_EXPORTER_OTLP_HEADERS: `x-honeycomb-team=${secret}`,
      },
      client,
      retried,
    );
    const response = await fetch(`${served.origin}/docs/relay`);
    await response.text();
    await served.close();
    // The export was attempted, with the header, and failed.
    expect(exports[0]?.headers["x-honeycomb-team"]).toBe(secret);
    expect(logged.join("\n")).toContain("Disabling exporter");
    for (const line of logged) {
      expect(line).not.toContain(secret);
    }
  });
});

describe("parseOtlpHeaders", () => {
  it("reads key=value entries, trimmed and percent-decoded", () => {
    expect(parseOtlpHeaders("x-honeycomb-team=abc")).toEqual([["x-honeycomb-team", "abc"]]);
    expect(parseOtlpHeaders(" A=1 , b = x%20y ,")).toEqual([
      ["a", "1"],
      ["b", "x y"],
    ]);
    expect(parseOtlpHeaders("k=a=b")).toEqual([["k", "a=b"]]);
  });

  it("refuses a malformed entry by its position, never echoing the value", () => {
    expect(() => parseOtlpHeaders("x-honeycomb-team")).toThrow(
      "OTEL_EXPORTER_OTLP_HEADERS: entry 1 is not key=value.",
    );
    expect(() => parseOtlpHeaders("a=1,b=%E0%A4%A")).toThrow(
      "OTEL_EXPORTER_OTLP_HEADERS: the value of entry 2 is not percent-encoded.",
    );
    expect(() => parseOtlpHeaders("a=1,b=x%0Dy")).toThrow(
      "OTEL_EXPORTER_OTLP_HEADERS: the value of entry 2 is not a valid header value.",
    );
    expect(() => parseOtlpHeaders("a=1,b=x%00y")).toThrow(
      "OTEL_EXPORTER_OTLP_HEADERS: the value of entry 2 is not a valid header value.",
    );
    expect(() => parseOtlpHeaders("bad name=1")).toThrow(
      "OTEL_EXPORTER_OTLP_HEADERS: the name of entry 1 is not a valid header name.",
    );
    expect(() => parseOtlpHeaders("x\ny=1")).toThrow(
      "OTEL_EXPORTER_OTLP_HEADERS: the name of entry 1 is not a valid header name.",
    );
    try {
      parseOtlpHeaders("secret-value");
    } catch (error) {
      expect(String(error)).not.toContain("secret-value");
    }
  });
});
