// The app's subscribe function: its own fetch and event-stream reader for gratos-server's
// GraphQL over SSE ("distinct connections": one request per subscription, `event: next` per
// payload, then `event: complete`). A stream that ends without `event: complete`, whose
// connection fails while it is read (a deploy, a dropped connection), whose fetch gets no answer
// at all (between a deploy's instances), or that a server shutting down refuses (a 503
// SERVER_SHUTTING_DOWN: it reached the old instance during a deploy) is resubscribed, within one
// budget of attempts in a row without an event; one that completes, cannot be opened otherwise,
// sends a payload that does not parse, or is unsubscribed is not, and neither is an operation
// without a persisted id (it fails before any fetch). A documentId the server no
// longer trusts (a page from before a deploy) reloads the page once, through `onStaleDocument`.
import { Observable } from "relay-runtime";
import type { GraphQLResponse, RequestParameters, Variables } from "relay-runtime";

import { isStaleDocument } from "../reload.ts";
import { parseJson } from "./convert.ts";
import { createConverter } from "./convertV02.ts";
import { requestBody } from "./fetchGraphQL.ts";

export interface EventStreamOptions {
  readonly url: string;
  readonly fetch?: typeof fetch;
  /**
   * How many times in a row a stream may end (or its connection fail, or its fetch get no answer)
   * without `complete`, and without an event, before it fails. Default 5.
   */
  readonly maxReconnects?: number;
  /** The wait before the n-th reconnect is n times this. Default 500 ms. */
  readonly reconnectDelayMs?: number;
  /**
   * Called when the server no longer trusts the subscription's documentId: true when it reloads
   * the page (app/reload.ts), and the subscription then never settles. Default: none.
   */
  readonly onStaleDocument?: (() => boolean) | undefined;
}

/** The code of a subscription refused by a server that is shutting down (closeStreams()). */
export const SHUTTING_DOWN = "SERVER_SHUTTING_DOWN";

/** Whether a response is gratos-server's 503 SERVER_SHUTTING_DOWN: subscribe again. */
const isShuttingDown = async (response: Response): Promise<boolean> => {
  if (response.status !== 503) {
    return false;
  }
  const body: unknown = await response.json().catch(() => undefined);
  const errors = typeof body === "object" && body !== null && "errors" in body ? body.errors : [];
  return (
    Array.isArray(errors) &&
    errors.some(
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "extensions" in error &&
        typeof error.extensions === "object" &&
        error.extensions !== null &&
        "code" in error.extensions &&
        error.extensions.code === SHUTTING_DOWN,
    )
  );
};

interface SseEvent {
  readonly event: string;
  readonly data: string;
}

/** The events of an event-stream body (comment lines, such as a heartbeat, are skipped). */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  // A "\r" that ends a chunk may be the first half of a "\r\n" split across chunks: it waits
  // for the next chunk before line endings are normalized.
  let carriage = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        return;
      }
      const text = carriage + decoder.decode(chunk.value, { stream: true });
      carriage = text.endsWith("\r") ? "\r" : "";
      buffer += text.slice(0, text.length - carriage.length).replaceAll("\r\n", "\n");
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let event = "message";
        const data: Array<string> = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith(":")) {
            continue;
          }
          const colon = line.indexOf(":");
          const field = colon === -1 ? line : line.slice(0, colon);
          const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (field === "event") {
            event = value;
          } else if (field === "data") {
            data.push(value);
          }
        }
        if (data.length > 0 || event !== "message") {
          yield { event, data: data.join("\n") };
        }
        end = buffer.indexOf("\n\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Waits `ms`, or less if `signal` aborts first. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** A Relay subscribe function over gratos-server's SSE. */
export const createSubscribe =
  (options: EventStreamOptions) =>
  (params: RequestParameters, variables: Variables): Observable<GraphQLResponse> =>
    Observable.create<GraphQLResponse>((sink) => {
      const doFetch = options.fetch ?? globalThis.fetch;
      const maxReconnects = options.maxReconnects ?? 5;
      const delayMs = options.reconnectDelayMs ?? 500;
      const controller = new AbortController();
      const run = async () => {
        // The persisted id, never the text (see requestBody), built once: an operation without an
        // id throws here, out of run(), and fails at once, never as a fetch to retry.
        const body = requestBody(params, variables);
        let reconnects = 0;
        for (;;) {
          let received = false;
          // Why the last attempt ended: undefined when its stream's body ended, else the fetch's
          // or the read's failure.
          let dropped: unknown;
          let response: Response | undefined;
          try {
            response = await doFetch(options.url, {
              method: "POST",
              headers: { "content-type": "application/json", accept: "text/event-stream" },
              body,
              signal: controller.signal,
            });
          } catch (error: unknown) {
            // No answer at all (the old instance gone and the new one not reached yet, a dropped
            // network), or the unsubscribe's abort (checked below): the same as a stream that
            // ended without an event, within the same budget.
            dropped = error;
          }
          if (response !== undefined) {
            if (!response.ok || response.body === null) {
              if (!(await isShuttingDown(response))) {
                throw new Error(`The subscription failed: HTTP ${response.status}`);
              }
              // The old instance of a deploy: the same as a stream that ended, subscribe again.
            }
            const events = readEvents(response.body ?? new ReadableStream());
            try {
              for (;;) {
                let step: IteratorResult<SseEvent>;
                try {
                  step = await events.next();
                } catch (error: unknown) {
                  // The connection failed while the stream was read: the same as an end.
                  dropped = error;
                  break;
                }
                if (step.done === true) {
                  break;
                }
                const event = step.value;
                if (event.event === "complete") {
                  sink.complete();
                  return;
                }
                if (event.event === "next") {
                  received = true;
                  // A payload that does not parse throws out of run(): the subscription fails.
                  const parsed = parseJson(event.data);
                  if (isStaleDocument(parsed) && options.onStaleDocument?.() === true) {
                    // The page is reloading: nothing more reaches Relay.
                    return;
                  }
                  for (const payload of createConverter()(parsed).payloads) {
                    sink.next(payload);
                  }
                }
              }
            } finally {
              await events.return(undefined);
            }
          }
          if (controller.signal.aborted) {
            return;
          }
          // Ended, dropped or unanswered without `complete`: resubscribe. A stream that delivered
          // events resets the count.
          reconnects = received ? 1 : reconnects + 1;
          if (reconnects > maxReconnects) {
            throw new Error("The subscription kept ending without completing.", { cause: dropped });
          }
          await pause(delayMs * reconnects, controller.signal);
          if (controller.signal.aborted) {
            return;
          }
        }
      };
      run().catch((error: unknown) => {
        if (!controller.signal.aborted) {
          sink.error(error instanceof Error ? error : new Error(String(error)));
        }
      });
      return () => {
        controller.abort();
      };
    });
