// Holds back a page's /graphql responses in a browser test, and lets them through part by part.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { parseJson } from "../app/relay/convert.ts";
import type { JsonValue } from "../app/relay/convert.ts";

/** The response being forwarded: the bytes read so far, and how far they were let through. */
interface Forwarded {
  readonly response: ServerResponse;
  /** "\r\n" + the bytes read so far, so the first delimiter matches like the others. */
  buffer: string;
  readonly delimiter: string;
  /** Where each delimiter found so far ends, in `buffer`. */
  readonly ends: Array<number>;
  written: number;
  released: number;
  done: boolean;
}

interface Gate {
  /**
   * Lets the next part of the response through to the page, and returns its JSON; undefined
   * once the response is over.
   */
  readonly next: () => Promise<JsonValue | undefined>;
  /** How many /graphql requests went through the gate. */
  readonly requests: () => number;
  readonly close: () => Promise<void>;
}

/**
 * Holds back the page's /graphql responses (page.route): each request goes to a proxy in the
 * test process, which reads the site's real multipart response as it streams in, and forwards
 * its bytes one part at a time, each only when the test calls next(). A part reaches the
 * browser with the delimiter after it, which is when the page's reader hands it on.
 */
export const gateGraphql = async (page: Page): Promise<Gate> => {
  const upstream = new URL("/graphql", test.info().project.use.baseURL ?? "http://127.0.0.1:3000");
  let requests = 0;
  let current: Forwarded | undefined;
  const changed: Array<() => void> = [];
  const notify = () => {
    for (const wake of changed.splice(0)) {
      wake();
    }
  };
  const proxy = createServer((request: IncomingMessage, response: ServerResponse) => {
    requests += 1;
    const number = requests;
    // next() is about the latest request's response, from now on.
    current = undefined;
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void (async () => {
        const answer = await fetch(upstream, {
          method: request.method ?? "POST",
          headers: {
            "content-type": request.headers["content-type"] ?? "application/json",
            accept: request.headers.accept ?? "*/*",
          },
          body: Buffer.concat(chunks),
        });
        const contentType = answer.headers.get("content-type") ?? "";
        const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1] ?? "-";
        response.writeHead(answer.status, { "content-type": contentType });
        const state: Forwarded = {
          response,
          buffer: "\r\n",
          delimiter: `\r\n--${boundary}`,
          ends: [],
          written: 2,
          released: 0,
          done: false,
        };
        if (number === requests) {
          current = state;
          notify();
        }
        const decoder = new TextDecoder();
        for await (const chunk of answer.body ?? []) {
          state.buffer += decoder.decode(chunk, { stream: true });
          let from = state.ends.at(-1) ?? 0;
          for (;;) {
            const index = state.buffer.indexOf(state.delimiter, from);
            if (index === -1) {
              break;
            }
            from = index + state.delimiter.length;
            state.ends.push(from);
          }
          notify();
        }
        state.done = true;
        notify();
      })();
    });
  });
  await new Promise<void>((resolve) => {
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const address = proxy.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await page.route("**/graphql", (route) =>
    route.continue({ url: `http://127.0.0.1:${port}/graphql` }),
  );
  const changes = () =>
    new Promise<void>((resolve) => {
      changed.push(resolve);
    });
  return {
    next: async () => {
      for (;;) {
        const state = current;
        // Part n is complete once delimiter n + 1 (the one after it) has arrived.
        const end = state?.ends[state.released + 1];
        if (state !== undefined && end !== undefined) {
          const start = state.ends[state.released] ?? 0;
          const raw = state.buffer.slice(start, end - state.delimiter.length);
          state.response.write(state.buffer.slice(state.written, end));
          state.written = end;
          state.released += 1;
          const json = raw.slice(raw.indexOf("\r\n\r\n") + 4);
          return parseJson(json);
        }
        if (state?.done === true) {
          state.response.end(state.buffer.slice(state.written));
          state.written = state.buffer.length;
          return undefined;
        }
        await changes();
      }
    },
    requests: () => requests,
    close: async () => {
      await page.unroute("**/graphql");
      current?.response.end();
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => {
        proxy.close(() => {
          resolve();
        });
      });
    },
  };
};
