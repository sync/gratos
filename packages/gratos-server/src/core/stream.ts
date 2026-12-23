// The streamed encoders (docs/plan.html M4b, D2, R1): incremental (`@defer`/`@stream`) results as
// multipart/mixed, in the negotiated format (deferSpec=20220824, the one Apollo Client 3 reads,
// incrementalSpec=v0.2, graphql 17's own, or incrementalSpec=relay, graphql 17's converted into
// the payloads Relay reads, relayPayloads.ts; the framing is the same, the Content-Type names the
// format), and subscription events as GraphQL-over-SSE "distinct connections" (`event: next` per
// payload, then `event: complete`).
//
// Both share one pull loop over the execution's payloads:
// - each payload goes through the result hooks (`process`: onResult masking and reporting) before
//   it is framed;
// - a rejected pull (a source that failed) aborts the core signal, becomes a GraphQL error
//   payload, goes through the same hooks, and is sent as the final payload, then the stream ends
//   (`complete`, or the closing boundary) and the iterator's `return()` is awaited;
// - an incremental result whose payloads end after one that said `hasNext: true` gets a last
//   payload with an error and `hasNext: false`, through the same hooks, so the client (Apollo
//   Client) marks the result complete;
// - a payload that frames to nothing (Relay's payloads need nothing from a part that only
//   announces work, say) sends nothing, and the same pull takes the next one: a pull that returns
//   without enqueueing would leave the reader's read() pending for ever (a high-water mark of 0
//   starts a new pull only when a read arrives during one);
// - once the core signal is aborted (the client left), the body ends at once, even with a payload
//   still queued, and a rejected pull is a cancellation (graphql's AbortError, or a cancelled()
//   sentinel): it skips the hooks and nothing more is sent;
// - closing the stream early (a body cancel, or the core signal aborting) aborts the core signal
//   first, so cooperative sources stop (one waiting on `info.getAbortSignal()`), and only then
//   awaits the iterator's `return()`: a `return()` alone can wait forever on a pending pull.
//   The core signal aborts inside the request's execution wrappers (`enter`): graphql-js closes
//   the @stream sources from its own listener on that signal, so the abort is part of closing them.
// - each abort of the core signal the stream makes carries an internal reason (abortReason.ts):
//   `client` for a body cancel, `source` for a failed source, `stream` for a failed stream.
// - GraphQL-over-SSE sends a heartbeat (a `:` comment line) once `heartbeatMs` pass with no
//   event, driven by reads (see `pull`): the body has a high-water mark of 0, so its desiredSize
//   never rises above 0 and cannot drive it. Each pull races the source's one pending `next()`
//   (never more than one in flight) against a one-shot timer; when the timer wins, the comment is
//   enqueued and the pull returns, and the `next()` stays pending for the following pull. A
//   reader that stops reading triggers no pull, so it is sent nothing to buffer. The pending
//   `next()` has one continuation, attached once, which also takes its rejection: a heartbeat
//   adds no handler, and a source that fails during a pause raises no unhandled rejection (its
//   error is the next pull's payload). The timer is cleared on every way the stream ends.
import { GraphQLError } from "graphql";
import type { ExecutionResult } from "graphql";

import { abortAs } from "./abortReason.ts";
import type { AbortKind } from "./abortReason.ts";
import { MULTIPART_BOUNDARY, MULTIPART_MIXED, RELAY_PAYLOADS, TEXT_EVENT_STREAM } from "./http.ts";
import type { MultipartFormat } from "./http.ts";
import { createRelayConverter } from "./relayPayloads.ts";
import type { Logger } from "./types.ts";

/** A payload on its way out, with the `hasNext` the execution gave it (multipart only). */
export interface StreamPayload {
  readonly result: ExecutionResult;
  readonly hasNext: boolean;
}

/** Runs a synchronous entry into execution inside the request's execution wrappers. */
export type Enter = <T>(run: () => T) => T;

/**
 * Runs one of the core's own entries that must happen whatever the wrappers do (an abort of the
 * core signal, the close of a source) inside the request's execution wrappers. A wrapper that
 * throws is logged with `message` (a logger that throws as well is ignored), and `run` runs
 * directly when it had not run yet (its result is kept when it had). A throw from `run` itself
 * propagates.
 */
export const enterOrRun = <T>(enter: Enter, logger: Logger, message: string, run: () => T): T => {
  let ran: { readonly value: T } | undefined;
  let threw: { readonly error: unknown } | undefined;
  try {
    return enter(() => {
      try {
        const value = run();
        ran = { value };
        return value;
      } catch (error) {
        threw = { error };
        throw error;
      }
    });
  } catch (error) {
    if (threw !== undefined && threw.error === error) {
      throw error;
    }
    try {
      logger.error(message, error);
    } catch {
      // A logger that throws too never skips the fallback, nor changes what `run` gave.
    }
    if (ran !== undefined) {
      return ran.value;
    }
    if (threw !== undefined) {
      throw threw.error;
    }
    return run();
  }
};

/** The payloads still to come, pulled one at a time. */
export interface PayloadSource {
  readonly next: () => Promise<IteratorResult<StreamPayload, void>>;
  /** Closes the execution's iterator (its source's `finally`, cleanup). */
  readonly return: () => Promise<void>;
}

/** What one streamed response needs from the core. */
export interface StreamOptions {
  /** The first payload, already through the result hooks (the initial incremental result). */
  readonly first: StreamPayload | undefined;
  readonly rest: PayloadSource | undefined;
  /** The result hooks (onResult), run on every later payload. */
  readonly process: (result: ExecutionResult) => ExecutionResult;
  /** Turns a rejected pull into the GraphQL error the client gets (before `process`). */
  readonly failure: (error: unknown) => GraphQLError;
  /**
   * The core's request signal, and the controller that aborts it. The stream aborts it inside
   * `enter`: execution's listeners on it close sources (graphql-js closes @stream sources).
   */
  readonly controller: AbortController;
  /** Enters the request's execution wrappers (`wrapExecution`). */
  readonly enter: Enter;
  /**
   * The incoming request's own signal: the client leaving. Watched until the closing frame is
   * queued, also after the core signal was aborted to stop a failed source.
   */
  readonly clientSignal: AbortSignal;
  readonly logger: Logger;
  /** Called once the stream has ended normally: its closing frame is in the body. */
  readonly onEnd: () => void;
  /**
   * Called when the stream releases its execution, however it ended (normally, failed, cancelled,
   * or the core signal aborted). May be called more than once.
   */
  readonly onRelease?: (() => void) | undefined;
  /**
   * The heartbeat interval, in milliseconds, for a stream type that has one (GraphQL-over-SSE);
   * `undefined` for none.
   */
  readonly heartbeatMs: number | undefined;
}

const encoder = new TextEncoder();

/** How a stream type frames its payloads. */
interface Framing {
  readonly contentType: string;
  /** What comes before the first payload (or before `end`, when there is none). */
  readonly start: string;
  /**
   * One payload, ready for the client to read as soon as it arrives, or `undefined` when it sends
   * nothing. Throws a FramingError when the payload cannot be converted (Relay's payloads).
   */
  readonly frame: (payload: StreamPayload) => string | undefined;
  /** What ends the stream, after the last payload. */
  readonly end: string;
  /**
   * Whether the client needs a payload with `hasNext: false` before the stream ends (multipart:
   * Apollo Client marks the result complete only then).
   */
  readonly lastPayloadRequired: boolean;
  /** What keeps an idle stream alive (an SSE comment line), or `undefined` for none. */
  readonly heartbeat: string | undefined;
}

/** A payload that could not be converted for its format (the cause is the converter's error). */
class FramingError extends Error {
  override readonly name = "FramingError";
}

/** The terminal payload of an incremental result that ended after a `hasNext: true` payload. */
const prematureEnd = (): ExecutionResult => ({
  errors: [new GraphQLError("The incremental result ended before its last payload.")],
});

/**
 * multipart/mixed with boundary "-". Every chunk ends with a delimiter (`\r\n---`): a client
 * that splits on the delimiter (Apollo Client) reads a part only once the delimiter after it has
 * arrived, so a part must never wait for the next one. A part therefore starts with the CRLF that
 * ends its delimiter line, and the stream ends with `--` (the close delimiter). On the wire this
 * is byte for byte Apollo Server's framing; only the chunk edges differ, so the close delimiter
 * never needs an empty part before it.
 */
/** One multipart part: its JSON, then the delimiter after it. */
const part = (json: string): string =>
  `\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${json}\r\n---`;

const multipartFraming = (format: MultipartFormat): Framing => {
  // Relay's payloads: each part an array of them, from one converter per response.
  const relay = format === RELAY_PAYLOADS ? createRelayConverter() : undefined;
  return {
    // The format's own parameter (`deferSpec=20220824`, `incrementalSpec=v0.2` or
    // `incrementalSpec=relay`) names what the parts hold.
    contentType: `${MULTIPART_MIXED}; boundary="${MULTIPART_BOUNDARY}"; ${format}`,
    start: "\r\n---",
    frame:
      relay === undefined
        ? ({ result, hasNext }) => part(JSON.stringify({ ...result, hasNext }))
        : ({ result, hasNext }) => {
            let payloads: ReturnType<typeof relay.convert>;
            try {
              payloads = relay.convert(result, hasNext);
            } catch (error) {
              throw new FramingError("The payload could not be converted.", { cause: error });
            }
            return payloads.length === 0 ? undefined : part(JSON.stringify(payloads));
          },
    end: "--\r\n",
    lastPayloadRequired: true,
    heartbeat: undefined,
  };
};

const sseFraming: Framing = {
  contentType: `${TEXT_EVENT_STREAM}; charset=utf-8`,
  start: "",
  frame: ({ result }) => `event: next\ndata: ${JSON.stringify(result)}\n\n`,
  end: "event: complete\ndata:\n\n",
  lastPayloadRequired: false,
  // A comment line, then the blank line that ends it as an event the client ignores.
  heartbeat: ":\n\n",
};

/** How the source's pending `next()` settled. */
type Pulled =
  | { readonly ok: true; readonly pulled: IteratorResult<StreamPayload, void> }
  | { readonly ok: false; readonly error: unknown };

/** What a pull waits for: the pending `next()`, or the heartbeat's timer. */
type Woken = Pulled | "heartbeat";

const streamResponse = (framing: Framing, options: StreamOptions): Response => {
  const { first, rest, process, failure, controller, enter, clientSignal, logger, onEnd } = options;
  const { signal } = controller;
  const heartbeatMs = framing.heartbeat === undefined ? undefined : options.heartbeatMs;
  /** Set once the stream has ended or was cancelled: nothing more may touch its controller. */
  let finished = false;
  /** Whether `framing.start` has been sent. */
  let started = false;
  let pendingFirst = first;
  /** The bytes of one chunk, preceded by `framing.start` in the first one. */
  const chunk = (text: string): Uint8Array => {
    const prefix = started ? "" : framing.start;
    started = true;
    return encoder.encode(prefix + text);
  };
  /** Removes the abort listeners once the stream has ended. */
  const listening = new AbortController();
  /**
   * Set when the stream aborts the core signal itself to stop a failed source while it still
   * sends that source's error: that abort is not the client leaving.
   */
  let stoppingSource = false;
  let closing: Promise<void> | undefined;

  /** Whether the source's one `next()` is in flight (never more than one). */
  let inFlight = false;
  /** How that `next()` settled, when it did while no pull was waiting (a paused reader). */
  let settledPull: Pulled | undefined;
  /** Wakes the pull that waits, with the `next()`'s outcome or the heartbeat. */
  let wake: ((woken: Woken) => void) | undefined;
  /** The heartbeat's one-shot timer, while a pull waits. */
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearHeartbeat = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  /**
   * Starts the source's `next()`, with its one continuation: it wakes the waiting pull, or keeps
   * the outcome for the next one. It takes the rejection too, so none goes unhandled.
   */
  const startPull = (source: PayloadSource): void => {
    inFlight = true;
    const settle = (pulled: Pulled): void => {
      inFlight = false;
      const waiting = wake;
      if (waiting === undefined) {
        settledPull = pulled;
        return;
      }
      wake = undefined;
      clearHeartbeat();
      waiting(pulled);
    };
    let pending: Promise<IteratorResult<StreamPayload, void>>;
    try {
      pending = source.next();
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(
      (pulled) => {
        settle({ ok: true, pulled });
      },
      (error: unknown) => {
        settle({ ok: false, error });
      },
    );
  };

  /**
   * The source's next outcome: one that settled while no pull waited, else the pending `next()`
   * (started when none is in flight), raced against the heartbeat's timer when there is one.
   */
  const nextOf = (source: PayloadSource): Woken | Promise<Woken> => {
    if (settledPull !== undefined) {
      const pulled = settledPull;
      settledPull = undefined;
      return pulled;
    }
    if (!inFlight) {
      startPull(source);
    }
    return new Promise<Woken>((resolve) => {
      wake = resolve;
      if (heartbeatMs !== undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          if (wake === resolve) {
            wake = undefined;
            resolve("heartbeat");
          }
        }, heartbeatMs);
      }
    });
  };

  /**
   * Aborts the core signal inside the request's execution wrappers, with a reason of `kind`. A
   * throwing wrapper is logged and the signal aborted anyway, so a stop still reaches the sources
   * and releases them.
   */
  const abortCore = (kind: AbortKind): void => {
    enterOrRun(enter, logger, "gratos-server: a wrapExecution wrapper failed on an abort.", () => {
      abortAs(controller, kind);
    });
  };

  /** Closes the execution's iterator once; its own failure is not the client's concern. */
  const release = (): Promise<void> => {
    clearHeartbeat();
    listening.abort();
    options.onRelease?.();
    closing ??= (async () => {
      try {
        await rest?.return();
      } catch (error) {
        logger.error("gratos-server: closing a streamed result failed.", error);
      }
    })();
    return closing;
  };

  /**
   * Stops an execution that is still running: the core signal first (cooperative sources stop, a
   * pending pull rejects), with a reason of `kind`, then `return()`.
   */
  const stop = (kind: AbortKind): Promise<void> => {
    clearHeartbeat();
    listening.abort();
    abortCore(kind);
    return release();
  };

  const body = new ReadableStream<Uint8Array>(
    {
      start: (stream) => {
        // The client left (the core signal aborted) while nothing cancelled the body: the body
        // ends at once, so nothing still queued (the initial result, a closing delimiter) goes
        // out, and the execution stops. The signal is aborted already, so `return()` comes after.
        const leave = (): void => {
          if (finished) {
            return;
          }
          finished = true;
          pendingFirst = undefined;
          clearHeartbeat();
          stream.close();
          // The core signal has aborted already (the client's reason, or the core's own).
          void stop("client");
        };
        if (signal.aborted || clientSignal.aborted) {
          leave();
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            if (!stoppingSource) {
              leave();
            }
          },
          { once: true, signal: listening.signal },
        );
        // The client leaving is watched on its own signal too, so it still ends the body while
        // the stream sends a failed source's error after aborting the core signal itself.
        clientSignal.addEventListener("abort", leave, { once: true, signal: listening.signal });
      },
      pull: async (stream) => {
        if (finished) {
          return;
        }
        /** Sends the last chunk and ends the stream normally. */
        const end = async (text: string): Promise<void> => {
          finished = true;
          clearHeartbeat();
          stream.enqueue(chunk(text));
          stream.close();
          onEnd();
          await release();
        };
        /**
         * Fails the stream (a throwing result hook, a payload that cannot be serialized) and stops
         * the execution, as a cancel would: the core signal first, then `return()`.
         */
        const fail = async (message: string, error: unknown): Promise<void> => {
          finished = true;
          clearHeartbeat();
          logger.error(message, error);
          stream.error(error);
          await stop("stream");
        };
        /** Runs the result hooks on a payload, or fails the stream when one throws. */
        const processed = async (result: ExecutionResult): Promise<ExecutionResult | undefined> => {
          try {
            return process(result);
          } catch (hookError) {
            await fail("gratos-server: a result hook failed on a streamed payload.", hookError);
            return undefined;
          }
        };
        /**
         * Sends one payload, and ends the stream after the last one. Once the body has ended (the
         * client left while a result hook ran, say), the payload is not serialized, and a failure
         * to serialize it concerns no one. False when the payload framed to nothing and the
         * stream goes on: the caller pulls the next one.
         */
        const sendPayload = async (payload: StreamPayload): Promise<boolean> => {
          if (finished) {
            return true;
          }
          let framed: string | undefined;
          try {
            framed = framing.frame(payload);
          } catch (error) {
            if (finished) {
              return true;
            }
            if (error instanceof FramingError) {
              await fail(
                "gratos-server: a streamed payload could not be converted to Relay's payloads.",
                error.cause,
              );
              return true;
            }
            // JSON.stringify throws on a bigint or a cycle (in extensions a hook added, say).
            await fail("gratos-server: a streamed payload could not be serialized.", error);
            return true;
          }
          // Serializing runs user code (toJSON), which may have ended the body too.
          if (finished) {
            return true;
          }
          if (rest === undefined || !payload.hasNext) {
            await end((framed ?? "") + framing.end);
            return true;
          }
          if (framed === undefined) {
            return false;
          }
          stream.enqueue(chunk(framed));
          return true;
        };

        /**
         * One pull of the source: true once this read is answered (a payload or a heartbeat sent,
         * the stream ended or failed), false when the payload framed to nothing.
         */
        const pullOnce = async (source: PayloadSource): Promise<boolean> => {
          if (finished) {
            return true;
          }
          const woken = await nextOf(source);
          if (woken === "heartbeat") {
            // Nothing for a whole interval, with the reader waiting: the comment keeps the
            // connection alive, and the pending next() is the following pull's.
            if (!finished && framing.heartbeat !== undefined) {
              stream.enqueue(chunk(framing.heartbeat));
            }
            return true;
          }
          if (!woken.ok) {
            const { error } = woken;
            // Once the client has left (the body already ended), a rejected pull is a cancellation
            // (graphql's AbortError, a cancelled() sentinel), not a failure: nothing is reported.
            if (finished) {
              return true;
            }
            // The source failed. The execution is stopped as a cancel stops it: the core signal
            // first (so a cleanup that waits on the signal ends), while the body still sends the
            // error; `return()` comes once the last payload is sent. The source's error is that
            // last payload, through the same result hooks. A client that leaves before the closing
            // frame is queued still ends the body (its own signal is still watched).
            stoppingSource = true;
            abortCore("source");
            // A listener on the core signal may have made the client leave right away (the body
            // has ended): nothing is reported then, as for any rejected pull once it has left.
            if (finished) {
              return true;
            }
            const result = await processed({ errors: [failure(error)] });
            if (result !== undefined) {
              await sendPayload({ result, hasNext: false });
            }
            return true;
          }
          const { pulled } = woken;
          if (finished) {
            return true;
          }
          if (pulled.done === true) {
            if (framing.lastPayloadRequired) {
              // Every payload sent so far said `hasNext: true` (the stream ends at the first that
              // does not): the client gets a last one, with an error, through the result hooks.
              const result = await processed(prematureEnd());
              if (result !== undefined) {
                await sendPayload({ result, hasNext: false });
              }
              return true;
            }
            await end(framing.end);
            return true;
          }
          const result = await processed(pulled.value.result);
          return result === undefined
            ? true
            : sendPayload({ result, hasNext: pulled.value.hasNext });
        };

        if (pendingFirst !== undefined) {
          const payload = pendingFirst;
          pendingFirst = undefined;
          if (await sendPayload(payload)) {
            return;
          }
        }
        if (rest === undefined) {
          return;
        }
        // Until a payload is sent or the stream ends (see sendPayload).
        for (;;) {
          if (await pullOnce(rest)) {
            return;
          }
        }
      },
      cancel: async () => {
        finished = true;
        clearHeartbeat();
        await stop("client");
      },
    },
    { highWaterMark: 0 },
  );
  // No proxy or browser may cache or buffer a stream.
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": framing.contentType,
      "cache-control": "no-cache",
      "x-accel-buffering": "no",
    },
  });
};

/**
 * An incremental result (or a single result for a multipart-only client) as multipart/mixed, with
 * the Content-Type of `format`, the negotiated one.
 */
export const multipartResponse = (options: StreamOptions, format: MultipartFormat): Response =>
  streamResponse(multipartFraming(format), options);

/** Subscription events (or a single result for an SSE client) as GraphQL-over-SSE. */
export const sseResponse = (options: StreamOptions): Response =>
  streamResponse(sseFraming, options);
