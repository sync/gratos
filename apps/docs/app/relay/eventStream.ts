// The app's subscribe function: its own fetch and event-stream reader for gratos-server's
// GraphQL over SSE ("distinct connections": one request per subscription, `event: next` per
// payload, then `event: complete`). A stream that ends without `event: complete` (a deploy, a
// dropped connection) is resubscribed; one that completes, fails or is unsubscribed is not.
import { Observable } from "relay-runtime";
import type { GraphQLResponse, RequestParameters, Variables } from "relay-runtime";

import { parseJson, toRelayPayloads } from "./convert.ts";

export interface EventStreamOptions {
  readonly url: string;
  readonly fetch?: typeof fetch;
  /** How many times in a row a stream may end without `complete` before it fails. Default 5. */
  readonly maxReconnects?: number;
  /** The wait before the n-th reconnect is n times this. Default 500 ms. */
  readonly reconnectDelayMs?: number;
}

interface SseEvent {
  readonly event: string;
  readonly data: string;
}

/** The events of an event-stream body (comment lines, such as a heartbeat, are skipped). */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true }).replaceAll("\r\n", "\n");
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
        let reconnects = 0;
        for (;;) {
          const response = await doFetch(options.url, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "text/event-stream" },
            body: JSON.stringify({
              query: params.text,
              operationName: params.name,
              variables,
            }),
            signal: controller.signal,
          });
          if (!response.ok || response.body === null) {
            throw new Error(`The subscription failed: HTTP ${response.status}`);
          }
          let received = false;
          for await (const event of readEvents(response.body)) {
            if (event.event === "complete") {
              sink.complete();
              return;
            }
            if (event.event === "next") {
              received = true;
              for (const payload of toRelayPayloads(parseJson(event.data)).payloads) {
                sink.next(payload);
              }
            }
          }
          if (controller.signal.aborted) {
            return;
          }
          // Ended without `complete`: resubscribe. A stream that delivered events resets the count.
          reconnects = received ? 1 : reconnects + 1;
          if (reconnects > maxReconnects) {
            throw new Error("The subscription kept ending without completing.");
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
