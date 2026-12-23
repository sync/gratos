import { GraphQLError } from "graphql";
import type { ExecutionResult, GraphQLSchema } from "graphql";

import type { MultipartFormat } from "../../src/core/http.ts";
import { multipartResponse } from "../../src/core/stream.ts";
import type { PayloadSource } from "../../src/core/stream.ts";
import { createServer, incremental, reportErrors } from "../../src/index.ts";
import type { Logger, Plugin } from "../../src/index.ts";
import { gate, post } from "./http.ts";
import { readMultipart, readUntil } from "./stream.ts";

/** A fresh server per query. Leave decoding to each format's test. */
export const incrementalRequest =
  <Calls>(fixture: () => { schema: GraphQLSchema; calls: Calls }) =>
  async (
    query: string,
    accept: string | null,
    plugins: ReadonlyArray<Plugin> = [incremental()],
  ) => {
    const { schema, calls } = fixture();
    const server = createServer({ schema, plugins });
    const response = await server.handle(post({ query }, { accept }));
    return { response, text: await response.text(), calls, schema: server.control.schema() };
  };

/** One item, then a pull only return() ends. The caller chooses which pulls to count together. */
export const watchedList = (
  watched: { returns: number },
  counter: { pulls: number } = { pulls: 0 },
) => {
  const release = Promise.withResolvers<IteratorResult<number>>();
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => {
        counter.pulls += 1;
        return counter.pulls === 1 ? Promise.resolve({ done: false, value: 1 }) : release.promise;
      },
      return: () => {
        watched.returns += 1;
        release.resolve({ done: true, value: undefined });
        return Promise.resolve({ done: true, value: undefined });
      },
    }),
  };
};

export const heldQuery = (count?: (name: string) => void) => {
  const hold = gate();
  const fields = {
    hello: () => {
      count?.("hello");
      return "world";
    },
    slow: async () => {
      count?.("slow");
      await hold.promise;
      return "slow";
    },
    async *list() {
      count?.("list");
      yield 1;
      yield 2;
      yield 3;
    },
    items: () => [
      { id: "1", name: "one" },
      { id: "2", name: "two" },
    ],
  };
  return { hold, fields };
};

export const observeResults = (schema: GraphQLSchema) => {
  const reported: Array<GraphQLError> = [];
  const seen: Array<unknown> = [];
  const server = createServer({
    schema,
    plugins: [
      incremental(),
      reportErrors((error) => {
        reported.push(error);
      }),
      {
        onResult: (payload) => {
          seen.push(payload);
        },
      },
    ],
  });
  return { server, reported, seen };
};

export const readInitial = (response: Response) => {
  if (response.body === null) {
    throw new Error("no body");
  }
  return readUntil(response.body, (sofar) => readMultipart(sofar).length === 1);
};

/** A logger that keeps what it is given. */
export const recordingLogger = (): Logger & { readonly errors: Array<string> } => {
  const errors: Array<string> = [];
  return {
    errors,
    warn: () => undefined,
    error: (message) => {
      errors.push(message);
    },
  };
};

/**
 * The core's multipart response over a source of later payloads that graphql-js never gives (one
 * that fails, ends early or never closes), with `process` as its result hook.
 */
export const respondFrom = (
  initial: ExecutionResult,
  rest: PayloadSource,
  format: MultipartFormat,
  {
    controller = new AbortController(),
    process = (payload) => payload,
  }: {
    readonly controller?: AbortController;
    readonly process?: (payload: ExecutionResult) => ExecutionResult;
  } = {},
): Response =>
  multipartResponse(
    {
      first: { result: initial, hasNext: true },
      rest,
      process,
      failure: (error) => new GraphQLError(error instanceof Error ? error.message : String(error)),
      controller,
      enter: (run) => run(),
      clientSignal: new AbortController().signal,
      logger: recordingLogger(),
      onEnd: () => undefined,
      heartbeatMs: undefined,
    },
    format,
  );
