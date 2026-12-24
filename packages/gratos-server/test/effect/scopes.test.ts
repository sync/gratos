// Which request scope a resolver's Effect runs in: the one of the execution its `info` belongs to,
// with no AsyncLocalStorage, however late the Effect comes and whatever wraps the resolver.
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { createServer, incremental } from "../../src/index.ts";
import type { GratosResolver, GratosSchema } from "../../src/index.ts";
import { effect, effectSchema, makeGuard } from "../../src/effect/index.ts";
import { currentScope } from "../../src/effect/state.ts";
import { flush, gate, gql, post } from "../support/http.ts";
import { makeSchema } from "../support/schema.ts";
import type { Resolvers } from "../support/schema.ts";
import { expectChildOf, recordingTracer } from "./support.ts";

const effects = (sdl: string, resolvers: Resolvers): GratosSchema =>
  effectSchema(makeSchema(sdl, resolvers), {
    failure: (error: never) => error,
    isFailure: (_error): _error is never => false,
  });

/** A POST that can be passed to handle() again: every read of its body is a new one. */
const reusable = (query: string): Request => {
  const request = post({ query });
  const text = JSON.stringify({ query });
  Object.defineProperties(request, {
    body: { get: () => new Blob([text]).stream() },
    bodyUsed: { get: () => false },
  });
  return request;
};

describe("the scope of a late Effect", () => {
  it("is its own execution's, once its Request object was used again", async () => {
    const tracer = recordingTracer();
    const late = gate();
    const hold = gate();
    const held = gate();
    const started: Array<string> = [];
    let calls = 0;
    const server = createServer({
      schema: effects("type Query { late: String fails: Int! held: String }", {
        Query: {
          // In the first execution only: an Effect that comes once the second is running.
          late: () => {
            calls += 1;
            return calls === 1
              ? late.promise.then(() =>
                  Effect.sync(() => {
                    started.push("late");
                    return "late";
                  }),
                )
              : null;
          },
          // The first execution ends here, without waiting for `late`.
          fails: () => {
            if (calls === 1) {
              throw new Error("over");
            }
            return 1;
          },
          held: () =>
            calls === 1
              ? null
              : Effect.promise(() => {
                  held.resolve();
                  return hold.promise.then(() => "held");
                }),
        },
      }),
      plugins: [effect({ context: tracer.context })],
    });
    const request = reusable("query Q { late fails held }");
    const first = await server.handle(request);
    expect(await first.text()).toContain('"data":null');
    const second = server.handle(request);
    await held.promise;
    late.resolve();
    await flush();
    hold.resolve();
    expect(await (await second).json()).toEqual({ data: { late: null, fails: 1, held: "held" } });
    // The first request is over, so its Effect never starts: it does not join the second.
    expect(started).toEqual([]);
    expect(tracer.named("graphql Q")).toHaveLength(2);
    expect(tracer.named("resolve Query.late")).toEqual([]);
    expectChildOf(tracer.named("resolve Query.held")[0], tracer.named("graphql Q")[1]);
  });
});

const copying =
  (resolve: GratosResolver | undefined): GratosResolver =>
  (source, args, context, info) =>
    resolve?.(source, args, context, { ...info });

describe("the scope of a wrapped resolver", () => {
  it("is found through a wrapper that copies info, in a query and in deferred work", async () => {
    const tracer = recordingTracer();
    const bound: Array<boolean> = [];
    const inner = effects("type Query { now: String later: String }", {
      Query: {
        now: (_source, _args, _context, info) => {
          bound.push(currentScope(info) !== undefined);
          return Effect.sync(() => "now");
        },
        later: (_source, _args, _context, info) => {
          bound.push(currentScope(info) !== undefined);
          return Effect.sync(() => "later");
        },
      },
    });
    const server = createServer({
      schema: {
        ...inner,
        fields: Object.fromEntries(
          Object.entries(inner.fields).map(([at, { resolve }]) => [
            at,
            { resolve: copying(resolve) },
          ]),
        ),
      },
      plugins: [incremental(), effect({ context: tracer.context })],
    });
    const response = await server.handle(
      post({ query: "query Q { now ... @defer { later } }" }, { accept: "multipart/mixed" }),
    );
    expect(await response.text()).toContain('"later":"later"');
    expect(bound).toEqual([true, true]);
    const [operation] = tracer.named("graphql Q");
    expectChildOf(tracer.named("resolve Query.now")[0], operation);
    expectChildOf(tracer.named("resolve Query.later")[0], operation);
  });

  it.each([
    ["query", []],
    ["mutation", ["slow"]],
  ])(
    "in a %s, once a sibling's failure gave up on its field: %j starts",
    async (kind, expected) => {
      const late = gate();
      const wait = gate();
      const nulled = gate();
      const started: Array<string> = [];
      const root = {
        object: () => ({}),
        wait: () => wait.promise.then(() => "waited"),
      };
      const server = createServer({
        schema: effects(
          `type Object { slow: String must: Int! }
         type Query { object: Object wait: String }
         type Mutation { object: Object wait: String }`,
          {
            Query: root,
            Mutation: root,
            Object: {
              slow: (_source, _args, _context, info) => {
                info.signal.addEventListener("abort", () => nulled.resolve());
                return late.promise.then(() => Effect.sync(() => started.push("slow")));
              },
              must: () => null,
            },
          },
        ),
        plugins: [effect()],
      });
      const answer = gql(
        server,
        `${kind} { object { slow must } ${kind === "query" ? "wait" : ""} }`,
      );
      await (kind === "query" ? nulled.promise : flush());
      late.resolve();
      await flush();
      expect(started).toEqual(expected);
      wait.resolve();
      expect((await answer).body).toMatchObject({ data: { object: null } });
    },
  );

  it("interrupts the Effect of a copied info when the engine gives up on its field", async () => {
    const interrupted = gate();
    const started = gate();
    const inner = effects("type Query { box: Box } type Box { slow: String fails: Int! }", {
      Query: { box: () => ({}) },
      Box: {
        slow: () =>
          Effect.sync(() => {
            started.resolve();
          }).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interrupted.resolve();
              }),
            ),
          ),
        fails: () =>
          started.promise.then(() => {
            throw new Error("no");
          }),
      },
    });
    const slow = inner.fields["Box.slow"]?.resolve;
    const server = createServer({
      schema: {
        ...inner,
        fields: {
          ...inner.fields,
          "Box.slow": {
            resolve: (source, args, context, info) => slow?.(source, args, context, { ...info }),
          },
        },
      },
      plugins: [effect()],
    });
    expect((await gql(server, "{ box { slow fails } }")).body).toMatchObject({
      data: { box: null },
    });
    await interrupted.promise;
  });
});

describe("a server without effect()", () => {
  const guard = makeGuard<never>({
    authorize: () => true,
    refuse: () => {
      throw new Error("never refused");
    },
    timeout: "10 millis",
  });
  const slow = () =>
    guard.guard({ effect: Effect.succeed("done").pipe(Effect.delay("40 millis")) });
  const server = createServer({
    schema: effects("type Query { read: String } type Mutation { write: String }", {
      Query: { read: slow },
      Mutation: { write: slow },
    }),
  });

  it("gives a mutation no query timeout", async () => {
    expect((await gql(server, "mutation { write }")).body).toEqual({ data: { write: "done" } });
  });

  it("still gives a query its timeout", async () => {
    expect((await gql(server, "{ read }")).body).toMatchObject({
      data: { read: null },
      errors: [{ message: "Request timeout" }],
    });
  });
});

describe("a wrapped resolver called by hand", () => {
  const { fields } = effects("type Query { now: String }", {
    Query: { now: () => Effect.sync(() => "now") },
  });
  const resolve = fields["Query.now"]?.resolve;

  it("runs outside any request, with what a test gives of an info", () => {
    // @ts-expect-error -- a test's stub.
    expect(resolve?.(undefined, {}, undefined, {})).toBe("now");
  });

  it("says that a wrapper forgot the info", () => {
    // @ts-expect-error -- as JavaScript has it.
    expect(() => resolve?.(undefined, {}, undefined)).toThrow(/was called without its info/);
  });
});
