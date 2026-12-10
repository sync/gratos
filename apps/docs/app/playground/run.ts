// The playground's fetcher (docs/plan.html D7): POSTs a query as text to /graphql/playground and
// hands over each payload as it arrives, numbered, with the time since the request was sent. It
// reads the body with the app's multipart reader (app/relay/multipart.ts), but never converts a
// payload for Relay: an arbitrary query may use @defer without a label, which Relay requires and
// neither graphql-js executor supplies, and the playground shows what the server sent. So it asks
// for graphql 17's format (ACCEPT_V02), never for Relay's own payloads, which refuse an unlabelled
// @defer (docs/plan.html R1).
import type { JsonObject } from "gratos-server";

import { PLAYGROUND_PATH } from "../../src/playground/limits.ts";
import { ACCEPT_V02 } from "../relay/fetchGraphQL.ts";
import { readParts } from "../relay/multipart.ts";

/** The playground's GraphQL route. */
export const PLAYGROUND_ENDPOINT = PLAYGROUND_PATH;

/** The variables field: empty means none, else a JSON object. */
export type ParsedVariables =
  | { readonly ok: true; readonly value: JsonObject | undefined }
  | { readonly ok: false; readonly message: string };

/** Whether a value JSON.parse returned is an object (not an array, not null). */
const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parseVariables = (text: string): ParsedVariables => {
  if (text.trim() === "") {
    return { ok: true, value: undefined };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  return isJsonObject(value)
    ? { ok: true, value }
    : { ok: false, message: 'the variables are a JSON object, such as { "slug": "relay" }.' };
};

/** One payload, as the server sent it. */
export interface Payload {
  /** 1 for the first payload of the response. */
  readonly n: number;
  /** When it arrived, in milliseconds after the request was sent. */
  readonly ms: number;
  /** Its JSON, indented two spaces (as sent, when it is not JSON). */
  readonly text: string;
}

/** The response's head: its status and Content-Type, and when it arrived. */
export interface Head {
  readonly status: number;
  readonly contentType: string;
  readonly ms: number;
}

export interface RunOptions {
  readonly query: string;
  readonly variables?: JsonObject | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onHead: (head: Head) => void;
  readonly onPayload: (payload: Payload) => void;
  readonly fetch?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
}

/** How a response ended. */
export interface Ran {
  readonly payloads: number;
  /**
   * Whether the response said it was done: a single result, or a last part with `hasNext:
   * false`. A multipart body that ends without one was cut short (the 5 s deadline).
   */
  readonly complete: boolean;
  /** When the body ended, in milliseconds after the request was sent. */
  readonly ms: number;
}

/** A part's text, indented, and its parsed value. */
interface Indented {
  readonly text: string;
  readonly value: unknown;
}

/** `text` indented, when it is JSON; else as it came. */
const indented = (text: string): Indented => {
  try {
    const value: unknown = JSON.parse(text);
    return { text: JSON.stringify(value, null, 2), value };
  } catch {
    return { text, value: undefined };
  }
};

/** Whether a multipart part says the response goes on. */
const goesOn = (value: unknown): boolean =>
  typeof value === "object" && value !== null && "hasNext" in value && value.hasNext === true;

/** Runs `query` on the playground's route, reading every payload as it arrives. */
export const runQuery = async (options: RunOptions): Promise<Ran> => {
  const now = options.now ?? (() => performance.now());
  const send = options.fetch ?? fetch;
  const start = now();
  const response = await send(PLAYGROUND_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", accept: ACCEPT_V02 },
    body: JSON.stringify(
      options.variables === undefined
        ? { query: options.query }
        : { query: options.query, variables: options.variables },
    ),
    signal: options.signal ?? null,
  });
  const contentType = response.headers.get("content-type") ?? "";
  options.onHead({ status: response.status, contentType, ms: now() - start });
  const multipart = /^\s*multipart\/mixed\b/i.test(contentType);
  let n = 0;
  let last: unknown;
  for await (const part of readParts(response)) {
    if (part.trim() === "") {
      continue;
    }
    n += 1;
    const { text, value } = indented(part);
    last = value;
    options.onPayload({ n, ms: now() - start, text });
  }
  return { payloads: n, complete: n > 0 && (!multipart || !goesOn(last)), ms: now() - start };
};
