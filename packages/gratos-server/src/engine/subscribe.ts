// How the core runs a subscription (docs/plan.html M4b). The engine calls the source's resolver,
// reads the source and executes each event, in order. It closes the source once, when the client
// leaves, an event fails or the stream is closed, and `return()` settles when its cleanup is over.
import type { Arguments, ResolverField, SubscriptionResult } from "@gqqql/execution";

import { hookPayload } from "./errors.ts";
import type { Frame } from "./info.ts";
import { isPromiseLike } from "./promise.ts";
import type { PromiseOrValue } from "./promise.ts";
import type { GqlResult, SubscriptionEvents } from "./result.ts";
import { engine, readProperty } from "./schema.ts";
import type { EngineRequest, EngineSchema } from "./schema.ts";

/** The errors of a subscription that did not open: its source's are at the field, once it is called. */
const refusal = (errors: GqlResult, source: ResolverField | undefined): GqlResult =>
  source === undefined
    ? errors
    : { ...errors, errors: errors.errors?.map((error) => ({ path: source.path(), ...error })) };

const adopt = (
  events: SubscriptionResult,
  source: ResolverField | undefined,
): GqlResult | SubscriptionEvents =>
  "errors" in events
    ? refusal(hookPayload(events), source)
    : {
        events: {
          next: async () => {
            const pulled = await events.next();
            return pulled.done === true
              ? { done: true, value: undefined }
              : { done: false, value: hookPayload(pulled.value) };
          },
          return: async () => {
            await events.return?.();
          },
        },
      };

/** Opens a subscription: its events, or the errors-only result of one that could not start. */
export const subscribe = (
  { subscribeResolvers }: EngineSchema,
  request: EngineRequest,
): PromiseOrValue<GqlResult | SubscriptionEvents> => {
  let source: ResolverField | undefined;
  const opened = engine.subscribe<Frame>({
    ...request,
    fallbackSubscribeResolver: (root: unknown, args: Arguments, frame, field: ResolverField) => {
      source = field;
      return (subscribeResolvers[field.coordinate ?? ""] ?? readProperty)(root, args, frame, field);
    },
  });
  return isPromiseLike(opened)
    ? Promise.resolve(opened).then((events) => adopt(events, source))
    : adopt(opened, source);
};
