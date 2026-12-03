# Effect resolvers

A Gratos resolver may return an [Effect](https://effect.website): the compiler reads `Effect.Effect<A, E, R>` as a field of type `A`, as it reads `Promise<A>`, and `Stream.Stream<A, E, R>` as a subscription whose events are its items. The error type `E` stays yours, and so do the services `R`: the server's Effect layer runs every resolver in its request's fiber context, with your services, and maps your typed failures to GraphQL errors (see [The Effect layer](/docs/effect-layer)).

## Return types

What the compiler accepts:

| A resolver returns                                | The field's type        | Where                                   |
| ------------------------------------------------- | ----------------------- | --------------------------------------- |
| `Effect.Effect<A, E, R>`                          | `A` (like `Promise<A>`) | any field except a `Subscription` field |
| `Stream.Stream<A, E, R>`                          | `A`, one event per item | a `Subscription` field only             |
| `A`, `Promise<A>`                                 | `A`                     | any field except a `Subscription` field |
| `AsyncIterable<A>` or `Promise<AsyncIterable<A>>` | `A`, one event per item | a `Subscription` field                  |
| `AsyncIterable<A>` or `Promise<AsyncIterable<A>>` | `[A]`, a list           | any other field                         |

A list field that returns an `AsyncIterable` works on graphql-js, but not once the [`jit()`](/docs/server-plugins) plugin compiles its operation: graphql-jit reads lists only through `Symbol.iterator`, and fails the field with "Expected Iterable". With `jit()`, return an array there, or keep the field on graphql-js with `jit({ isSafe })`.

An Effect resolver reads its services with `yield*`, and fails with a tagged error, also with `yield*`. Here is a query field over a service, and the schema Gratos writes from it: the error and the services are not in the schema, only `A`.

```ts file=apps/docs/content/samples/effect-resolver/Order.ts
import type { ID, Float } from "gratos";
import { Context, Effect, Schema } from "effect";

/** An order, as the store keeps it. */
interface OrderRow {
  readonly id: string;
  readonly total: number;
}

/** The order store: a service, so a test provides its own. */
export class Orders extends Context.Service<
  Orders,
  { readonly byId: (id: string) => Effect.Effect<OrderRow | undefined> }
>()("sample/Orders") {}

/** The typed failure of a lookup that finds nothing. */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

/** @gqlType */
export class Order {
  /** @gqlField */
  readonly id: ID;
  /** @gqlField */
  readonly total: Float;

  constructor(row: OrderRow) {
    this.id = row.id;
    this.total = row.total;
  }
}

/** One order, by its id. @gqlQueryField */
export function order(id: ID): Effect.Effect<Order, NotFound, Orders> {
  return Effect.gen(function* () {
    const orders = yield* Orders;
    const row = yield* orders.byId(id);
    if (row === undefined) {
      return yield* new NotFound({ id });
    }
    return new Order(row);
  });
}
```

```graphql file=apps/docs/content/samples/effect-resolver/generated/schema.graphql
type Order {
  id: ID
  total: Float
}

type Query {
  """One order, by its id."""
  order(id: ID!): Order
}
```

A subscription returns the `Stream.Stream` itself. Each item is one event, and the subscription completes when the Stream ends:

```ts file=apps/docs/content/samples/subscription/countdown.ts
import type { Int } from "gratos";
import { Schedule, Stream } from "effect";

/**
 * Counts down from `from` to 0, one number a second: each number is one event, and the
 * subscription completes after 0.
 * @gqlSubscriptionField
 */
export function countdown(from: Int): Stream.Stream<Int> {
  return Stream.iterate(from, (n) => n - 1).pipe(
    Stream.take(from + 1),
    Stream.schedule(Schedule.spaced("1 second")),
  );
}

// graphql-js serves no schema without a query type, so this one has a query field too.
/** @gqlQueryField */
export function ping(): string {
  return "pong";
}
```

```graphql file=apps/docs/content/samples/subscription/generated/schema.graphql
type Query {
  ping: String
}

type Subscription {
  """
  Counts down from `from` to 0, one number a second: each number is one event, and the
  subscription completes after 0.
  """
  countdown(from: Int!): Int
}
```

A subscription never returns an `Effect.Effect`, not even `Effect.Effect<Stream.Stream<A>>`: the compiler rejects it and asks for the Stream. A source that needs an Effect to set up is a Stream built from it, with `Stream.unwrap`, or with the guard's `guardStream` (see [The Effect layer](/docs/effect-layer#guards)).

## The rules

The compiler enforces these, each with its own error:

- **Only the qualified names count**: `Effect.Effect` and `Stream.Stream`, from `import { Effect, Stream } from "effect"`. A bare `Effect<A>` gets an error that suggests `Effect.Effect<A>`. A type of your own named `Effect` stays a normal type. A renamed import (`import { Effect as Fx }`, or `import * as Fx from "effect/Effect"`) is not detected either: it gets an error that suggests importing `Effect` under its own name.
- **The Effect is the outermost wrapper.** `Effect.Effect<Promise<A>>`, `Promise<Effect.Effect<A>>`, `Array<Effect.Effect<A>>` and an Effect around a Stream are errors, so the field's type and its markers come from one outer Effect.
- **A Stream is a subscription.** On a query or object field, `Stream.Stream` is an error: it would compile to a list and fail at run time.
- **Neither is an input.** An argument, an input field, or the return type of a `@gqlContext` function cannot be an Effect or a Stream.

The runtime is more lenient than the compiler, for hand-written schemas passed to `effectSchema`: a `resolve` may return an Effect, an `Exit`, a plain value, or a Promise of any of them, and a `subscribe` may return a `Stream`, an `AsyncIterable`, or an Effect or a Promise of either. In a Gratos model, keep to the table above.

## What the compiler generates

Every method field gets its own explicit `resolve`, and its arguments are passed positionally, in your parameter order. The resolver returns your Effect as it is; the Effect layer runs it:

```ts file=apps/docs/content/samples/effect-resolver/generated/schema.ts
resolve(_source, args) {
    return queryOrderResolver(args.id);
}
```

Gratos writes two markers in a field's `extensions.gratos`:

- **`semanticNonNull: true`** on an Effect field under `strictSemanticNullability`. The generated `assertNonNull` cannot see inside an Effect, so the Effect layer checks the value the Effect succeeds with: a null becomes a field error ("Cannot return null for semantically non-nullable field."). This site's schema is strict, so its Effect fields carry it:

  ```ts file=apps/docs/src/generated/schema.ts
  extensions: {
      gratos: {
          semanticNonNull: true
      }
  },
  ```

  A subscription keeps the generated `assertNonNull` on its per-event `resolve`, so a null item is one event with an error, and the subscription carries on.
- **`jit: false`** on a field whose resolver takes a `GqlInfo` parameter: the `jit()` plugin keeps every operation that selects it on graphql-js, because graphql-jit's `info` has no `getAbortSignal()`.

## Testing a resolver

A resolver is a plain Effect: run it with a fake layer, with no server. Its typed failure is a value you compare:

```ts file=apps/docs/test/samples.test.ts
describe("an Effect resolver", () => {
  it.effect("finds an order", () =>
    Effect.gen(function* () {
      const found = yield* order("o-1").pipe(Effect.provide(FakeOrders));
      expect(found.total).toBe(42);
    }),
  );

  it.effect("fails with its typed error when there is none", () =>
    Effect.gen(function* () {
      const exit = yield* order("o-2").pipe(Effect.provide(FakeOrders), Effect.exit);
      expect(exit).toEqual(Exit.fail(new NotFound({ id: "o-2" })));
    }),
  );
});
```

A Stream subscription is a plain Stream, and Effect's `TestClock` runs its schedule without waiting:

```ts file=apps/docs/test/samples.test.ts
describe("a Stream subscription", () => {
  it.effect("counts down to 0, one number a second", () =>
    Effect.gen(function* () {
      const fiber = yield* countdown(3).pipe(Stream.runCollect, Effect.forkChild);
      yield* TestClock.adjust("4 seconds");
      expect(yield* Fiber.join(fiber)).toEqual([3, 2, 1, 0]);
    }),
  );
});
```

Compare a typed failure that crossed a span (`Effect.withSpan`, or `Effect.fn` with a name) with `Effect.flip` and the error itself: its `Exit` carries a stack annotation, so it is not equal to a fresh `Exit.fail(error)`.

## The development loop

The build has no watch mode. Run your app with `gratos dev`: it regenerates the schema on each save, on a TypeScript session it keeps warm, and runs your app with `GRATOS_DEV=1`. There, serve the app through `serveDev`, from the lazy `gratos/dev` entry. Put everything a save can change behind one entry module, which imports the generated schema and the app's wiring and exports the app's layer:

```ts file=examples/orders/src/app.ts
/** The app as a layer on an HttpServer, with the schema as generated now. */
export const app = (options: AppOptions = {}) => appLayer(getSchema(), options);
```

`serveDev` imports a new copy of that module on each save, builds its layer (the same layer a production start serves, which calls `HttpRouter.serve` itself), and sends the requests to it, in the same process: a save is answered in well under a second. The orders app's server:

```ts file=examples/orders/src/server.ts
/** The app: reloaded by serveDev on each save in dev, loaded once in production. */
const appLayer = dev
  ? Layer.unwrap(
      Effect.promise(() => import("gratos/dev")).pipe(
        Effect.map((gratos) =>
          gratos.serveDev({
            app: new URL("app.ts", import.meta.url),
            layer: (entry: { readonly app: typeof app }) => entry.app({ tracing }),
          }),
        ),
      ),
    )
  : Layer.unwrap(
      Effect.promise(() => import("./app.ts")).pipe(Effect.map((entry) => entry.app({ tracing }))),
    );
```

Import the entry module nowhere else in dev: a static import would load it once, and it would never reload. A type import (`import type { app } from "./app.ts"`) gives `layer`'s parameter its type, and type stripping erases it.

The previous copy retires as a production shutdown does: its requests get 100 ms, the rest are interrupted (an open subscription ends, and its client subscribes again; a mutation's work is never interrupted), then its layer is released. So each save starts the services' state, the caches and the subscriptions over. Keep resources in a Layer: a reload releases them, but not a side effect at a module's top level. The new copy's layer is built before the old one is released, so for a moment both are alive: a layer that holds something exclusive (its own port, a file lock) fails to build on every second save. Run such an app with `gratos dev --restart`, with its entry (`gratos dev --tsconfig src/tsconfig.json --restart src/server.ts`).

A file the compiler reads from outside the tsconfig's folder, and the app never loads (a type-only import of `../shared/types.ts`, say), is not watched: a save of it shows at the next save `gratos dev` sees.

When the models, the entry module or its layer do not build, every request, on any path, answers a 500 with one `GRATOS_ERROR` error and the diagnostics, until the next good save. A save that a reload cannot reach (the server's own file, a file it loaded only once, `package.json`) restarts the process instead, and so does `gratos dev --restart` on every save.

A production start loads the same entry module once, and never loads the compiler, TypeScript or the dev hooks.
