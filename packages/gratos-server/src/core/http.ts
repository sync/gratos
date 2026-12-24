// GraphQL-over-HTTP (docs/plan.html M4a "HTTP matrix", M4b, D2): POST only, JSON bodies, and
// Accept negotiation between application/graphql-response+json (the default) and
// application/json for single results, multipart/mixed for incremental results (in one of three
// formats: deferSpec=20220824, the default, incrementalSpec=v0.2, graphql 17's own, or
// incrementalSpec=relay, the payloads Relay's network layer reads; docs/plan.html R1) and
// text/event-stream for subscriptions, with the status rules for each. A client that accepts
// text/event-stream and no JSON type gets request errors (parse, validation, refusals…) as
// GraphQL-over-SSE, one `next` event then `complete`, with a 200 (graphql-sse's protocol,
// distinct connections mode); see `respond` in server.ts. A body larger than `maxBodyBytes`
// (createServer's option, default 1 MiB) gets 413: by its Content-Length when that is plain
// decimal digits, else once the bytes read pass the limit.
import type { GqlResult } from "../engine/result.ts";

import { statusFromErrors } from "./errors.ts";
import type { JsonObject, JsonValue, Params } from "./types.ts";

export const GRAPHQL_RESPONSE_JSON = "application/graphql-response+json";
export const APPLICATION_JSON = "application/json";
export const MULTIPART_MIXED = "multipart/mixed";
export const TEXT_EVENT_STREAM = "text/event-stream";

/** The `deferSpec` of the 2022 incremental format (the one Apollo Client 3 reads, the default). */
export const DEFER_SPEC = "20220824";

/**
 * The `incrementalSpec` of graphql 17's incremental format (`pending`, `incremental` with `id`,
 * `completed`): Apollo's incremental v0.2 media type, which that format follows.
 */
export const INCREMENTAL_SPEC = "v0.2";

/**
 * The `incrementalSpec` of Relay's own payloads (docs/plan.html R1): graphql 17's format, run by
 * `experimentalExecuteIncrementally` and converted after the result hooks into the flat payloads
 * Relay's network layer reads (relayPayloads.ts).
 */
export const INCREMENTAL_SPEC_RELAY = "relay";

/** The 2022 format: `deferSpec=20220824`. */
export const DEFER_SPEC_2022 = `deferSpec=${DEFER_SPEC}` as const;

/** graphql 17's format: `incrementalSpec=v0.2`. */
export const INCREMENTAL_SPEC_V02 = `incrementalSpec=${INCREMENTAL_SPEC}` as const;

/** Relay's payloads on the wire: `incrementalSpec=relay`. */
export const RELAY_PAYLOADS = `incrementalSpec=${INCREMENTAL_SPEC_RELAY}` as const;

/**
 * An incremental (`@defer`/`@stream`) format graphql 17 produces, named by the media type
 * parameter that selects it: `deferSpec=20220824` (graphql 17's `legacyExecuteIncrementally`, the
 * default) or `incrementalSpec=v0.2` (`experimentalExecuteIncrementally`).
 */
export type IncrementalFormat = typeof DEFER_SPEC_2022 | typeof INCREMENTAL_SPEC_V02;

/**
 * A format the multipart encoder sends: graphql 17's own two, or Relay's payloads, which are
 * converted from graphql 17's newer format (executedFormat).
 */
export type MultipartFormat = IncrementalFormat | typeof RELAY_PAYLOADS;

/** The format an operation is executed in, for the format the client negotiated. */
export const executedFormat = (format: MultipartFormat): IncrementalFormat =>
  format === RELAY_PAYLOADS ? INCREMENTAL_SPEC_V02 : format;

/** The multipart boundary the encoder uses. */
export const MULTIPART_BOUNDARY = "-";

export type MediaType = typeof GRAPHQL_RESPONSE_JSON | typeof APPLICATION_JSON;

/**
 * Every representation the core can send: multipart/mixed is three, one per incremental format
 * (its single results go out in the negotiated one's framing).
 */
type Representation =
  | MediaType
  | typeof TEXT_EVENT_STREAM
  | { readonly multipart: MultipartFormat };

/** What the client accepts, from its Accept header. */
export interface Accepted {
  /** The JSON type single results use, or `undefined` when the client accepts neither. */
  readonly json: MediaType | undefined;
  /**
   * The incremental (`@defer`/`@stream`) format multipart/mixed results are sent in, or
   * `undefined` when the client accepts neither.
   */
  readonly multipart: MultipartFormat | undefined;
  /** Subscription events, as GraphQL-over-SSE (distinct connections). */
  readonly eventStream: boolean;
}

const JSON_TYPES: ReadonlyArray<MediaType> = [GRAPHQL_RESPONSE_JSON, APPLICATION_JSON];

/** 0 when the range does not name the type, else its rank (3 exact, 2 type/*, 1 star/star). */
const rangeRank = (range: string, type: string): number => {
  if (range === type) {
    return 3;
  }
  if (range === `${type.slice(0, type.indexOf("/"))}/*`) {
    return 2;
  }
  return range === "*/*" ? 1 : 0;
};
/** The charset the core encodes in (`utf-8`, also spelt `utf8`). */
const UTF8 = /^utf-?8$/;

/** A quoted-string's content: the quotes removed and each backslash escape read as the escaped character. */
const unquote = (value: string): string =>
  value.length >= 2 && value.startsWith('"') && value.endsWith('"')
    ? value.slice(1, -1).replaceAll(/\\(.)/g, "$1")
    : value;

/**
 * Splits a header value on `separator`, except inside a quoted-string (RFC 9110 §5.6.4), where a
 * backslash escapes the next character. A comma in a quoted parameter value therefore stays in
 * its media range.
 */
const splitOutsideQuotes = (value: string, separator: "," | ";"): Array<string> => {
  const parts: Array<string> = [];
  let current = "";
  let quoted = false;
  let escaped = false;
  for (const char of value) {
    if (escaped) {
      escaped = false;
    } else if (quoted && char === "\\") {
      escaped = true;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === separator) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
};

/** One media range of an Accept header. */
interface MediaRange {
  readonly range: string;
  /** The `charset` parameter, lowercased and unquoted, when the range names one. */
  readonly charset: string | undefined;
  /** The `deferSpec` parameter, unquoted, when the range names one. */
  readonly deferSpec: string | undefined;
  /** The `incrementalSpec` parameter, unquoted and lowercased, when the range names one. */
  readonly incrementalSpec: string | undefined;
  /** The `boundary` parameter, unquoted, when the range names one. */
  readonly boundary: string | undefined;
  /**
   * A parameter other than `charset`, `deferSpec`, `incrementalSpec`, `boundary` and `q`, which
   * no representation of the core carries.
   */
  readonly hasOtherParameters: boolean;
  readonly quality: number;
}

const parseRange = (part: string): MediaRange => {
  const [range = "", ...pieces] = splitOutsideQuotes(part, ";").map((piece) =>
    piece.trim().toLowerCase(),
  );
  let charset: string | undefined;
  let deferSpec: string | undefined;
  let incrementalSpec: string | undefined;
  let boundary: string | undefined;
  let hasOtherParameters = false;
  let quality = 1;
  // Every parameter is read, wherever `q` sits: clients write `charset` after `q` too.
  for (const piece of pieces) {
    const equals = piece.indexOf("=");
    const name = (equals === -1 ? piece : piece.slice(0, equals)).trim();
    const value = unquote(equals === -1 ? "" : piece.slice(equals + 1).trim());
    if (name === "") {
      continue;
    }
    if (name === "q") {
      const parsed = Number(value);
      quality = Number.isFinite(parsed) ? parsed : 0;
    } else if (name === "charset") {
      charset = value;
    } else if (name === "deferspec") {
      deferSpec = value;
    } else if (name === "incrementalspec") {
      incrementalSpec = value;
    } else if (name === "boundary") {
      boundary = value;
    } else {
      hasOtherParameters = true;
    }
  }
  return { range, charset, deferSpec, incrementalSpec, boundary, hasOtherParameters, quality };
};

/**
 * 0 when the range does not match the representation as the core sends it, else its specificity:
 * the rank, tripled, plus one for each parameter the range names that the representation carries
 * (RFC 9110 §12.5.1: a more specific range takes precedence; a type always beats `type/*`,
 * whatever their parameters). The core sends its JSON and SSE types with `charset=utf-8`, and
 * multipart/mixed with `boundary="-"` and the parameter of its format (`deferSpec=20220824`,
 * `incrementalSpec=v0.2` or `incrementalSpec=relay`). A range with another charset, boundary,
 * deferSpec or incrementalSpec, with the parameter of another format, or with any other
 * parameter, does not match, so it can neither accept nor, with q=0, refuse what the core sends.
 * A multipart range that names no format matches each, equally.
 */
const specificity = (
  { range, charset, deferSpec, incrementalSpec, boundary, hasOtherParameters }: MediaRange,
  representation: Representation,
): number => {
  const type = typeof representation === "string" ? representation : MULTIPART_MIXED;
  const rank = rangeRank(range, type);
  if (rank === 0 || hasOtherParameters) {
    return 0;
  }
  if (typeof representation !== "string") {
    // The 2022 format is named by deferSpec, the others by incrementalSpec.
    const isLegacy = representation.multipart === DEFER_SPEC_2022;
    const spec = isLegacy ? deferSpec : incrementalSpec;
    const value =
      representation.multipart === DEFER_SPEC_2022
        ? DEFER_SPEC
        : representation.multipart === INCREMENTAL_SPEC_V02
          ? INCREMENTAL_SPEC
          : INCREMENTAL_SPEC_RELAY;
    if (
      charset !== undefined ||
      (isLegacy ? incrementalSpec : deferSpec) !== undefined ||
      (spec !== undefined && spec !== value) ||
      (boundary !== undefined && boundary !== MULTIPART_BOUNDARY)
    ) {
      return 0;
    }
    return rank * 3 + (spec === undefined ? 0 : 1) + (boundary === undefined ? 0 : 1);
  }
  if (
    deferSpec !== undefined ||
    incrementalSpec !== undefined ||
    boundary !== undefined ||
    (charset !== undefined && !UTF8.test(charset))
  ) {
    return 0;
  }
  return rank * 3 + (charset === undefined ? 0 : 1);
};

/** The quality the client gives a representation: that of its most specific matching range. */
const qualityOf = (ranges: ReadonlyArray<MediaRange>, representation: Representation): number => {
  let matched: { quality: number; specificity: number } | undefined;
  for (const range of ranges) {
    const rank = specificity(range, representation);
    if (rank > 0 && (matched === undefined || rank > matched.specificity)) {
      matched = { quality: range.quality, specificity: rank };
    }
  }
  return matched?.quality ?? 0;
};

/**
 * What a request without an Accept header gets: the default JSON type, every stream type, and the
 * default incremental format.
 */
const ACCEPT_ANY: Accepted = {
  json: GRAPHQL_RESPONSE_JSON,
  multipart: DEFER_SPEC_2022,
  eventStream: true,
};

/**
 * The incremental format multipart/mixed results go out in: the one with the highest quality,
 * on ties the 2022 format, then graphql 17's, then Relay's payloads, and `undefined` when none is
 * acceptable. The quality of graphql 17's format and of Relay's payloads is that of the most
 * specific range among those that name an `incrementalSpec`: a bare multipart/mixed, multipart/*
 * or star/star names no format and selects the 2022 one only, so with that one refused
 * (`deferSpec=20220824;q=0`) nothing is negotiated, and it never raises another format's quality
 * above what a range naming it gave.
 */
const multipartFormat = (ranges: ReadonlyArray<MediaRange>): MultipartFormat | undefined => {
  const named = ranges.filter((range) => range.incrementalSpec !== undefined);
  // Relay's payloads are asked for by a multipart range only (docs/plan.html R1).
  const relay = named.filter(
    (range) => range.range === MULTIPART_MIXED || range.range === "multipart/*",
  );
  // In the order ties are broken in.
  const candidates: ReadonlyArray<readonly [MultipartFormat, number]> = [
    [DEFER_SPEC_2022, qualityOf(ranges, { multipart: DEFER_SPEC_2022 })],
    [INCREMENTAL_SPEC_V02, qualityOf(named, { multipart: INCREMENTAL_SPEC_V02 })],
    [RELAY_PAYLOADS, qualityOf(relay, { multipart: RELAY_PAYLOADS })],
  ];
  let best: readonly [MultipartFormat, number] | undefined;
  for (const candidate of candidates) {
    if (candidate[1] > 0 && (best === undefined || candidate[1] > best[1])) {
      best = candidate;
    }
  }
  return best?.[0];
};

/**
 * Reads an Accept header. The JSON type is the supported one with the highest quality (taken from
 * its most specific matching range), preferring application/graphql-response+json on ties; the
 * incremental format is chosen the same way, preferring deferSpec=20220824 on ties, and
 * incrementalSpec=v0.2 or incrementalSpec=relay only when a range names it (multipartFormat). A range asking for a
 * charset other than utf-8 does not match, nor does one asking for an unknown deferSpec or
 * incrementalSpec. No Accept header accepts everything (the JSON default for single results, the
 * 2022 format for incremental ones). `undefined` means nothing acceptable (406).
 */
export const negotiate = (accept: string | null): Accepted | undefined => {
  if (accept === null || accept.trim() === "") {
    return ACCEPT_ANY;
  }
  if (accept.length > NEGOTIATED_MAX_LENGTH) {
    return negotiateRanges(accept);
  }
  if (NEGOTIATED.has(accept)) {
    return NEGOTIATED.get(accept);
  }
  const accepted = negotiateRanges(accept);
  if (NEGOTIATED.size >= NEGOTIATED_MAX_ENTRIES) {
    // The oldest entry goes (a Map keeps insertion order).
    const [oldest] = NEGOTIATED.keys();
    if (oldest !== undefined) {
      NEGOTIATED.delete(oldest);
    }
  }
  NEGOTIATED.set(accept, accepted);
  return accepted;
};

/**
 * negotiate()'s answers for the Accept values it has read (docs/plan.html "Faster everywhere",
 * S5): a client sends the same few values with every request, and parsing them was a third of a
 * small request's handle(). Bounded, since a client chooses the value: at most
 * NEGOTIATED_MAX_ENTRIES values, of at most NEGOTIATED_MAX_LENGTH characters each.
 */
const NEGOTIATED = new Map<string, Accepted | undefined>();
const NEGOTIATED_MAX_ENTRIES = 128;
const NEGOTIATED_MAX_LENGTH = 256;

/** negotiate()'s reading of a non-empty Accept value. */
const negotiateRanges = (accept: string): Accepted | undefined => {
  const ranges = splitOutsideQuotes(accept, ",").map(parseRange);
  let json: { mediaType: MediaType; quality: number } | undefined;
  for (const mediaType of JSON_TYPES) {
    const quality = qualityOf(ranges, mediaType);
    if (quality > 0 && (json === undefined || quality > json.quality)) {
      json = { mediaType, quality };
    }
  }
  const multipart = multipartFormat(ranges);
  const eventStream = qualityOf(ranges, TEXT_EVENT_STREAM) > 0;
  if (json === undefined && multipart === undefined && !eventStream) {
    return undefined;
  }
  return { json: json?.mediaType, multipart, eventStream };
};

/** True when the Content-Type is application/json (any parameters). */
export const isJsonContentType = (contentType: string | null): boolean => {
  if (contentType === null) {
    return false;
  }
  if (contentType === APPLICATION_JSON) {
    return true;
  }
  const semi = contentType.indexOf(";");
  const media = semi === -1 ? contentType : contentType.slice(0, semi);
  return media.trim().toLowerCase() === APPLICATION_JSON;
};

/** Why a body is not a well-formed GraphQL-over-HTTP request, or the params it holds. */
export type ReadParams =
  | { readonly _tag: "ok"; readonly params: Params }
  | { readonly _tag: "bad"; readonly message: string }
  | { readonly _tag: "tooLarge" };

const isString = (value: JsonValue | undefined): value is string => typeof value === "string";

/** A JSON object (the value comes from `JSON.parse`, so any plain object is one). */
export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A member that may be absent or null, else must pass `is`. */
const optional = <T extends JsonValue>(
  body: JsonObject,
  key: string,
  is: (value: JsonValue | undefined) => value is T,
): { readonly ok: true; readonly value: T | undefined } | { readonly ok: false } => {
  const value = body[key];
  if (value === undefined || value === null) {
    return { ok: true, value: undefined };
  }
  return is(value) ? { ok: true, value } : { ok: false };
};

/** Reused UTF-8 encoder and non-streaming single-chunk decoder. */
const textEncoder = new TextEncoder();
const singleChunkDecoder = new TextDecoder();

/** A Content-Length the core trusts for its fast path: plain decimal digits (RFC 9110 §8.6). */
const DECIMAL_DIGITS = /^[0-9]+$/;

/**
 * The intrinsic `%TypedArray%.prototype[Symbol.toStringTag]` getter. It reads a typed array's
 * internal name, so neither a custom `Symbol.toStringTag` nor another realm fools it, and it
 * returns undefined for anything that is not a typed array (a DataView included).
 */
const typedArrayTag = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  Symbol.toStringTag,
);

/** A Uint8Array (a Buffer included), from any realm: what `request.text()` accepts as a chunk. */
const isUint8Array = (value: unknown): value is Uint8Array =>
  typedArrayTag?.get?.call(value) === "Uint8Array";

/** The body was larger than the limit. */
const TOO_LARGE = Symbol("tooLarge");

/** The body could not be read as bytes (a failed stream, a chunk that is not bytes). */
const UNREADABLE = Symbol("unreadable");

/**
 * Reads the body as text, at most `maxBodyBytes` bytes of it. A declared Content-Length over the
 * limit refuses the body unread; one that is not plain decimal digits is ignored (`Number()`
 * alone would read `1e9`). The header is never trusted otherwise: the bytes are counted as they
 * arrive, before decoding, so a body that sends more than it declared, or a multibyte character
 * that straddles the limit, is still stopped. On the first chunk past the limit the reader is
 * cancelled without waiting for the cancellation (a source's cancel may never settle), and only
 * a body that fit is decoded.
 */
const readBody = async (
  request: Request,
  maxBodyBytes: number,
): Promise<string | typeof TOO_LARGE | typeof UNREADABLE> => {
  const declared = request.headers.get("content-length");
  if (declared !== null && DECIMAL_DIGITS.test(declared) && Number(declared) > maxBodyBytes) {
    return TOO_LARGE;
  }
  const { body } = request;
  if (body === null) {
    return "";
  }
  // A body a caller has started reading (and released) is not the request's body any more;
  // `request.text()` would reject it.
  if (request.bodyUsed) {
    return UNREADABLE;
  }
  let first: Uint8Array | undefined;
  let chunks: Array<Uint8Array> | undefined;
  let received = 0;
  try {
    // A body already read or locked throws here, as `request.text()` would reject.
    const reader = body.getReader();
    for (;;) {
      const read = await reader.read();
      if (read.done) {
        break;
      }
      // A source passed to `new Request` may enqueue anything; `request.text()` accepts only
      // Uint8Array chunks (a Buffer is one), from any realm, and rejects a DataView or another
      // typed array.
      const chunk: unknown = read.value;
      if (!isUint8Array(chunk)) {
        reader.cancel().catch(() => {});
        return UNREADABLE;
      }
      // An empty chunk adds nothing: keeping it would hold memory the count never sees.
      if (chunk.byteLength === 0) {
        continue;
      }
      received += chunk.byteLength;
      if (received > maxBodyBytes) {
        reader.cancel().catch(() => {});
        return TOO_LARGE;
      }
      // Capture a fixed-length view at receipt (so a length-tracking view over a resizable buffer
      // cannot grow past maxBodyBytes before decoding, and cross-realm chunks become same-realm).
      const view = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      if (first === undefined) {
        first = view;
      } else if (chunks === undefined) {
        chunks = [first, view];
      } else {
        chunks.push(view);
      }
    }
  } catch {
    return UNREADABLE;
  }
  if (chunks === undefined) {
    return first === undefined ? "" : singleChunkDecoder.decode(first);
  }
  const decoder = new TextDecoder();
  let text = "";
  for (const chunk of chunks) {
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
};

/** Reads and checks the JSON body, at most `maxBodyBytes` bytes of it (see readBody). */
export const readParams = async (request: Request, maxBodyBytes: number): Promise<ReadParams> => {
  const text = await readBody(request, maxBodyBytes);
  if (text === TOO_LARGE) {
    return { _tag: "tooLarge" };
  }
  const notJson: ReadParams = { _tag: "bad", message: "The request body is not valid JSON." };
  if (text === UNREADABLE) {
    return notJson;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return notJson;
  }
  if (!isJsonObject(body)) {
    return { _tag: "bad", message: "The request body must be a JSON object." };
  }
  const query = optional(body, "query", isString);
  if (!query.ok) {
    return { _tag: "bad", message: "`query` must be a string." };
  }
  // A persisted document's id (the persisted documents proposal): a string, and never with a
  // query, so the server never has to choose which of the two to run.
  const documentId = optional(body, "documentId", isString);
  if (!documentId.ok) {
    return { _tag: "bad", message: "`documentId` must be a string." };
  }
  if (documentId.value !== undefined && query.value !== undefined) {
    return { _tag: "bad", message: "Send either `documentId` or `query`, not both." };
  }
  const operationName = optional(body, "operationName", isString);
  if (!operationName.ok) {
    return { _tag: "bad", message: "`operationName` must be a string." };
  }
  const variables = optional(body, "variables", isJsonObject);
  if (!variables.ok) {
    return { _tag: "bad", message: "`variables` must be an object." };
  }
  const extensions = optional(body, "extensions", isJsonObject);
  if (!extensions.ok) {
    return { _tag: "bad", message: "`extensions` must be an object." };
  }
  return {
    _tag: "ok",
    params: {
      query: query.value,
      documentId: documentId.value,
      operationName: operationName.value,
      variables: variables.value,
      extensions: extensions.value,
    },
  };
};

/**
 * The HTTP status of a single result. A `gqlError` status applies when there is no data (absent
 * or null). Otherwise: under application/graphql-response+json a result without `data` (parse,
 * validation, variable-coercion or refusal errors) is a 400, and any result with a `data` entry
 * is a 200; under application/json every well-formed request gets 200.
 */
export const statusOf = (result: GqlResult, mediaType: MediaType): number => {
  const hasData = "data" in result && result.data !== undefined;
  if (!hasData || result.data === null) {
    const status = statusFromErrors(result.errors);
    if (status !== undefined) {
      return status;
    }
  }
  if (mediaType === GRAPHQL_RESPONSE_JSON && !hasData) {
    return 400;
  }
  return 200;
};

const JSON_HEADERS: Readonly<Record<MediaType, { readonly "content-type": string }>> = {
  [GRAPHQL_RESPONSE_JSON]: { "content-type": `${GRAPHQL_RESPONSE_JSON}; charset=utf-8` },
  [APPLICATION_JSON]: { "content-type": `${APPLICATION_JSON}; charset=utf-8` },
};

/**
 * A one-chunk JSON body that calls `onCancel` when the consumer cancels it. It is pulled only on
 * demand (highWaterMark 0), so a cancel that comes before the transport reads still reaches it.
 */
const jsonBody = (text: string, onCancel: () => void): ReadableStream<Uint8Array> => {
  const bytes = textEncoder.encode(text);
  return new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        controller.enqueue(bytes);
        controller.close();
      },
      cancel: () => {
        onCancel();
      },
    },
    { highWaterMark: 0 },
  );
};

/** `value` as JSON. A bigint, which JSON.stringify refuses, is a number with all its digits. */
export const jsonOf = (value: object): string => {
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify(value, (_key, member: unknown) =>
      typeof member === "bigint" ? JSON.rawJSON(String(member)) : member,
    );
  }
};

export const jsonResponse = (
  result: GqlResult,
  status: number,
  mediaType: MediaType,
  onCancel: () => void,
): Response =>
  new Response(jsonBody(jsonOf(result), onCancel), {
    status,
    headers: JSON_HEADERS[mediaType],
  });
