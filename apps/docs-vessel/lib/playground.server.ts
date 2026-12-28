// /graphql/playground on Vessel: the site's own route (apps/docs/src/playground/server.ts), whose
// slot of the limiter is held by a Scope. The site's host closes that Scope once it has written the
// answer. Vessel writes it here, from a web stream it reads one chunk at a time, each once the
// client has taken the one before; so the Scope is closed as Vessel reads the stream's end.
import { Effect, Exit, Scope } from "effect";
import type { Context } from "effect";
import { HttpEffect, HttpServerRequest } from "effect/http";
import type { HttpServerError, HttpServerResponse } from "effect/http";

import type { Services } from "../../docs/src/graphql.ts";
import { PLAYGROUND_LIMITS } from "../../docs/src/playground/limits.ts";
import { DEADLINE_GRACE_MS } from "../../docs/src/playground/server.ts";

type Route = (
  request: HttpServerRequest.HttpServerRequest,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpServerError.RequestError,
  Scope.Scope
>;

/**
 * `answer`, which calls `sent` once: as its end is read, as it fails, or as its reader leaves. It reads nothing ahead:
 * Effect's own stream does, and would end while Vessel still writes its last chunk. `signal` ends
 * it short.
 */
const untilSent = (answer: Response, signal: AbortSignal, sent: () => void): Response => {
  if (answer.body === null || signal.aborted) {
    sent();
    return answer;
  }
  const reader = answer.body.getReader();
  const ended = new AbortController();
  ended.signal.addEventListener("abort", sent, { once: true });
  const end = () => {
    ended.abort();
  };
  const leave = () => {
    end();
    reader.cancel().catch(() => undefined);
  };
  const body = new ReadableStream<Uint8Array>(
    {
      start: (controller) => {
        signal.addEventListener(
          "abort",
          () => {
            controller.error(signal.reason);
            leave();
          },
          { signal: ended.signal },
        );
      },
      pull: async (controller) => {
        let read;
        try {
          read = await reader.read();
        } catch (error) {
          end();
          controller.error(error);
          return;
        }
        if (ended.signal.aborted) {
          return;
        }
        if (read.done) {
          end();
          controller.close();
        } else {
          controller.enqueue(read.value);
        }
      },
      cancel: leave,
    },
    { highWaterMark: 0 },
  );
  return new Response(body, {
    status: answer.status,
    statusText: answer.statusText,
    headers: answer.headers,
  });
};

/**
 * Answers a request with `route`. Its slot is free again once the answer has been written, or as
 * the client leaves; or a moment after its deadline, when a client that stopped reading would
 * otherwise keep it.
 */
export const answerWith =
  (services: Context.Context<Services>, route: Route) =>
  async (request: Request): Promise<Response> => {
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(PLAYGROUND_LIMITS.deadlineMs + DEADLINE_GRACE_MS),
    ]);
    const scope = Scope.makeUnsafe();
    const handle = HttpEffect.toWebHandlerWith<Services, HttpServerRequest.HttpServerRequest>(
      services,
    )(
      // A web handler's effect is uninterruptible by default: a client that leaves before its answer
      // would hold its slot.
      Effect.interruptible(
        Effect.flatMap(HttpServerRequest.HttpServerRequest, (incoming) =>
          Scope.provide(route(incoming), scope),
        ),
      ),
    );
    const answer = await handle(new Request(request, { signal }));
    return untilSent(answer, signal, () => {
      Effect.runForkWith(services)(Scope.close(scope, Exit.void));
    });
  };
