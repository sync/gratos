// { "strictSemanticNullability": true }
import { Effect, Stream } from "effect";

/** @gqlType */
export class User {
  /** An Effect: the server checks the value it succeeds with. */
  /** @gqlField */
  name(): Effect.Effect<string> {
    return Effect.succeed("Ada");
  }

  /** A plain value: the server checks it too. */
  /** @gqlField */
  async email(): Promise<string> {
    return "ada@example.com";
  }
}

/** @gqlQueryField */
export function me(): Effect.Effect<User> {
  return Effect.succeed(new User());
}

/** The server checks each event. */
/** @gqlSubscriptionField */
export function names(): Stream.Stream<string> {
  return Stream.make("Ada");
}
