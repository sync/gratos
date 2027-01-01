// The dev loop (docs/plan.html M6, and "Faster everywhere", S8), on the real `pnpm dev` process:
// `gratos dev` over a copy of the app. A save reloads the app in the same process: the boot step's
// lines, then `Gratos: reloaded`. Broken models, services and layers answer GRATOS_ERROR until the
// next good save; each reload starts the APQ cache, the backend's rows and open subscriptions
// over. The restart fallback restarts the app (a new pid) for what a reload cannot reach, and
// `gratos dev --restart` runs M6's restart tests. Save-to-first-good-response is asserted within
// 10 s everywhere and, only when CI is unset, the median of each kind within its budget (250 ms
// for a reload, 2 s for a restart, checked once the file's saves are measured) and each save within
// four times it; in CI the bench job reports it (support/budget.ts, docs/plan.html F3).
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import { afterAll, afterEach, describe, expect, it } from "vitest";

import {
  AUTHORIZATION,
  childrenOf,
  copyApp,
  devCommand,
  post,
  start,
  until,
  withoutPs,
} from "./support/app.ts";
import type { AppCopy, Answer, Payload, Running } from "./support/app.ts";
import { budgetMisses, devLoopBounds, saveCapMs, timingsReport } from "./support/budget.ts";
import type { DevLoopTiming } from "./support/budget.ts";

const BOUNDS = devLoopBounds(process.env);
/** Bounds for waits that are not measured against the budget (a first boot, a failure). */
const BOOT_MS = 15_000;

const MODEL = "src/models/Order.ts";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

interface StartOptions {
  readonly restart?: boolean;
  /** Edits to the copy before the app starts. */
  readonly prepare?: (app: AppCopy) => void;
  readonly env?: Record<string, string>;
}

const startDev = async (
  options: StartOptions = {},
): Promise<{ readonly app: AppCopy; readonly dev: Running }> => {
  const app = copyApp();
  cleanups.push(app.remove);
  options.prepare?.(app);
  const { env, args } = devCommand({ restart: options.restart === true });
  const dev = await start(app.dir, args, { ...env, ...options.env });
  cleanups.push(dev.stop);
  return { app, dev };
};

const ORDER = { query: '{ order(id: "o-1") { id status } }' };
const LABEL = { query: '{ order(id: "o-1") { label } }' };
const OPEN = { order: { id: "o-1", status: "open" } };

const dataOf = (answer: Answer | undefined, expected: unknown): Answer | undefined =>
  answer !== undefined &&
  answer.status === 200 &&
  JSON.stringify(answer.body) === JSON.stringify({ data: expected })
    ? answer
    : undefined;

/** The first good answer to `payload`, polled; fails with the process output after `timeoutMs`. */
const firstGood = (dev: Running, payload: Payload, expected: unknown, timeoutMs: number) =>
  until(async () => dataOf(await post(dev.url, payload), expected), {
    timeoutMs,
    message: `no good answer to ${JSON.stringify(payload)}`,
    app: dev,
  });

/** The first answer to `payload` whose body mentions `text`. */
const answerMentioning = (dev: Running, payload: Payload, text: string) =>
  until(
    async () => {
      const answer = await post(dev.url, payload);
      return answer !== undefined && JSON.stringify(answer.body).includes(text)
        ? answer
        : undefined;
    },
    { timeoutMs: BOOT_MS, message: `no answer mentioning ${text}`, app: dev },
  );

/** Waits until the process output contains `text`. */
const outputHas = (dev: Running, text: string) =>
  until(async () => (dev.output().includes(text) ? true : undefined), {
    timeoutMs: BOOT_MS,
    message: `no ${JSON.stringify(text)} in the output`,
    app: dev,
  });

/** Writes `file` with `edit` applied, and returns the time of the save. */
const save = (app: AppCopy, file: string, edit: (source: string) => string): number => {
  const before = existsSync(app.path(file)) ? app.read(file) : "";
  const after = edit(before);
  expect(after).not.toBe(before);
  const savedAt = performance.now();
  writeFileSync(app.path(file), after);
  return savedAt;
};

const LABEL_FIELD = `
  /** @gqlField */
  label(): string {
    return \`\${this.id}:\${this.status}\`;
  }

  constructor(row: OrderRow) {`;

const addLabel = (source: string) =>
  source.replace("\n  constructor(row: OrderRow) {", LABEL_FIELD);

/** Whether a process is still running. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** SIGTERM to the supervisor alone (not its group), as a parent process would send it. */
const stopSupervisor = async (dev: Running): Promise<number> => {
  const startedAt = performance.now();
  process.kill(dev.pid, "SIGTERM");
  await dev.exited;
  return performance.now() - startedAt;
};

/** A folder of models whose resolver reads a JSON file, which loads once. */
const extraWithLabels = (name: string) => ({
  "Extra.ts":
    'import labels from "./labels.json" with { type: "json" };\n\n/** @gqlQueryField */\nexport function extra(): string {\n  return labels.name;\n}\n',
  "labels.json": `{ "name": "${name}" }\n`,
});

/** The 1-based line of the first line of `source` that contains `text`. */
const lineOf = (source: string, text: string): number =>
  source.split("\n").findIndex((line) => line.includes(text)) + 1;

const timings: Array<DevLoopTiming> = [];

/**
 * Records a save-to-first-good-response and asserts the correctness bound and the save's cap; the
 * budgets bound the medians, once the file's saves are measured (afterAll).
 */
const measured = (name: string, savedAt: number, kind: DevLoopTiming["kind"]): void => {
  const ms = performance.now() - savedAt;
  timings.push({ name, ms: Math.round(ms), kind });
  expect(ms, `${name}: the correctness bound`).toBeLessThanOrEqual(BOUNDS.correctnessBoundMs);
  const cap = saveCapMs(BOUNDS, kind);
  if (cap !== undefined) {
    expect(ms, `${name}: the ${kind}'s cap`).toBeLessThanOrEqual(cap);
  }
};

afterAll(() => {
  // Written even when a test failed, so the bench job reports what was measured; the failure
  // still fails its step.
  if (BOUNDS.timingsFile !== undefined) {
    writeFileSync(BOUNDS.timingsFile, timingsReport(timings));
  }
  // The budgets bound the medians of whatever the file measured, a filtered run's too.
  expect(budgetMisses(timings, BOUNDS)).toEqual([]);
});

/** What `saves` saves did, in a mode: reloads in one process, or a restart each. */
const expectSaves = (dev: Running, restart: boolean, saves: number): void => {
  if (restart) {
    expect(dev.restarts()).toBe(saves);
    expect(dev.boots()).toBe(saves + 1);
  } else {
    expect(dev.reloads()).toBe(saves);
    expect(dev.restarts()).toBe(0);
    expect(dev.boots()).toBe(1);
  }
};

// M6's scenarios, run both ways: reloaded in place (S8), and restarted on every save (--restart).
describe.each([
  { mode: "pnpm dev", restart: false },
  { mode: "gratos dev --restart", restart: true },
])("$mode", ({ restart }) => {
  const kind = restart ? "restart" : "reload";

  it("edits a model and sees the new field after one save", async () => {
    const { app, dev } = await startDev({ restart });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    expect(dev.output()).toContain("Gratos: the schema is up to date");
    expectSaves(dev, restart, 0);

    const savedAt = save(app, MODEL, addLabel);
    await firstGood(dev, LABEL, { order: { label: "o-1:open" } }, BOOT_MS);
    measured(`${kind}: edit → new field`, savedAt, kind);

    // The supervisor wrote the generated files, which never count as a save.
    expect(app.read("src/generated/schema.graphql")).toContain("label: String");
    await sleep(500);
    expectSaves(dev, restart, 1);
    expect(dev.output()).toContain("Gratos: wrote generated/schema.graphql, generated/schema.ts");
  });

  it("breaks the model, answers GRATOS_ERROR with the diagnostics, and recovers on the fix", async () => {
    const { app, dev } = await startDev({ restart });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);

    // A type Gratos cannot map to GraphQL.
    save(app, MODEL, (source) =>
      source.replace("  status: string;", "  status: Map<string, number>;"),
    );
    const broken = await until(
      async () => {
        const answer = await post(dev.url, ORDER);
        return answer?.status === 500 ? answer : undefined;
      },
      { timeoutMs: BOOT_MS, message: "no GRATOS_ERROR", app: dev },
    );
    expect(broken.body).toEqual({
      errors: [
        {
          message: expect.stringContaining(
            "Gratos could not build the schema: Unable to resolve type reference.",
          ),
          extensions: {
            code: "GRATOS_ERROR",
            diagnostics: [
              {
                message: expect.stringContaining("Unable to resolve type reference."),
                file: "src/models/Order.ts",
                line: lineOf(app.read(MODEL), "  status: Map<string, number>;"),
                column: 11,
              },
            ],
          },
        },
      ],
    });
    // Every request, whatever its method, until the next good save.
    const get = await fetch(`${dev.url}?query=${encodeURIComponent("{ __typename }")}`);
    expect(get.status).toBe(500);
    expect(get.headers.get("content-type")).toBe(
      "application/graphql-response+json; charset=utf-8",
    );
    expect(await get.json()).toMatchObject({ errors: [{ extensions: { code: "GRATOS_ERROR" } }] });
    expect(dev.output()).toContain(
      "every request answers 500 GRATOS_ERROR until the next good save",
    );

    // A syntax error: TypeScript's own diagnostic, through the same answer.
    save(app, MODEL, (source) =>
      source.replace("  status: Map<string, number>;", "  status: string = ;"),
    );
    await until(
      async () => {
        const answer = await post(dev.url, ORDER);
        return answer?.status === 500 && JSON.stringify(answer.body).includes("Expression expected")
          ? answer
          : undefined;
      },
      { timeoutMs: BOOT_MS, message: "no GRATOS_ERROR for the syntax error", app: dev },
    );

    const fixedAt = save(app, MODEL, (source) =>
      source.replace("  status: string = ;", "  status: string;"),
    );
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    measured(`${kind}: fix → recovered`, fixedAt, kind);
    await sleep(300);
    expectSaves(dev, restart, 3);
  });

  it("breaks a service, answers GRATOS_ERROR on every path, and recovers on the fix", async () => {
    const { app, dev } = await startDev({ restart });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);

    /** The first GRATOS_ERROR answer whose body mentions `text`. */
    const gratosError = (text: string) =>
      until(
        async () => {
          const answer = await post(dev.url, ORDER);
          return answer?.status === 500 && JSON.stringify(answer.body).includes(text)
            ? answer
            : undefined;
        },
        { timeoutMs: BOOT_MS, message: `no GRATOS_ERROR mentioning ${text}`, app: dev },
      );

    // A syntax error in a service the models import.
    save(app, "src/services/Bus.ts", (source) =>
      source.replace("PubSub.unbounded<Event>();", "PubSub.unbounded<Event>(;"),
    );
    const syntax = await gratosError("Expression expected");
    expect(syntax.body).toEqual({
      errors: [
        {
          message:
            "Gratos could not load the app: SyntaxError [ERR_INVALID_TYPESCRIPT_SYNTAX]: Expression expected",
          extensions: {
            code: "GRATOS_ERROR",
            diagnostics: [
              {
                message: "SyntaxError [ERR_INVALID_TYPESCRIPT_SYNTAX]: Expression expected",
                file: "src/services/Bus.ts",
                line: lineOf(app.read("src/services/Bus.ts"), "PubSub.unbounded<Event>(;"),
              },
            ],
          },
        },
      ],
    });
    // The terminal shows Node's report, with the source line.
    expect(dev.output()).toContain("PubSub.unbounded<Event>(;");

    // Every request answers it, on any path, not only /graphql.
    const other = await fetch(new URL("/health", dev.url));
    expect(other.status).toBe(500);
    expect(await other.json()).toMatchObject({
      errors: [{ extensions: { code: "GRATOS_ERROR" } }],
    });
    // Even a path a router could not decode (the failure is served with no router at all).
    const undecodable = await fetch(`${new URL(dev.url).origin}/%FF`, { method: "DELETE" });
    expect(undecodable.status).toBe(500);
    expect(await undecodable.json()).toMatchObject({
      errors: [{ extensions: { code: "GRATOS_ERROR" } }],
    });

    // A service only the app's wiring imports, which builds but throws when it is loaded.
    save(app, "src/services/Bus.ts", (source) =>
      source.replace("PubSub.unbounded<Event>(;", "PubSub.unbounded<Event>();"),
    );
    save(
      app,
      "src/services/FakeApi.ts",
      (source) => `${source}\nthrow new Error("FakeApi is broken");\n`,
    );
    const thrown = await gratosError("FakeApi is broken");
    expect(thrown.body).toEqual({
      errors: [
        {
          message: "Gratos could not load the app: Error: FakeApi is broken",
          extensions: {
            code: "GRATOS_ERROR",
            diagnostics: [{ message: "Error: FakeApi is broken" }],
          },
        },
      ],
    });

    // A layer that loads, but fails to build: the backend cannot start.
    save(app, "src/services/FakeApi.ts", (source) =>
      source
        .replace('\nthrow new Error("FakeApi is broken");\n', "")
        .replace(
          "  layer: withOrders(SEED_ORDERS),",
          '  layer: Layer.provideMerge(withOrders(SEED_ORDERS), Layer.effectDiscard(Effect.fail("the backend is down"))),',
        ),
    );
    const failed = await gratosError("the backend is down");
    expect(failed.body).toMatchObject({
      errors: [
        {
          message: expect.stringContaining("Gratos could not start the app"),
          extensions: { code: "GRATOS_ERROR" },
        },
      ],
    });

    const fixedAt = save(app, "src/services/FakeApi.ts", (source) =>
      source.replace(
        '  layer: Layer.provideMerge(withOrders(SEED_ORDERS), Layer.effectDiscard(Effect.fail("the backend is down"))),',
        "  layer: withOrders(SEED_ORDERS),",
      ),
    );
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    measured(`${kind}: service fix → recovered`, fixedAt, kind);
  });

  it("starts the APQ cache, the backend's rows and open subscriptions over on each save", async () => {
    const { app, dev } = await startDev({ restart });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);

    // Register the query under its hash, then answer the hash alone from the cache.
    const query = ORDER.query;
    const sha256Hash = Buffer.from(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(query)),
    ).toString("hex");
    const persisted = { extensions: { persistedQuery: { version: 1, sha256Hash } } };
    expect(dataOf(await post(dev.url, { query, ...persisted }), OPEN)).toBeDefined();
    expect(dataOf(await post(dev.url, persisted), OPEN)).toBeDefined();

    // An open subscription, which has received an event: the core answers with the first one,
    // the order as it is.
    const subscribe = async (id: string) => {
      const opened = await fetch(dev.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          authorization: AUTHORIZATION,
        },
        body: JSON.stringify({ query: `subscription { orderChanged(id: "${id}") { status } }` }),
        signal: AbortSignal.timeout(BOOT_MS),
      });
      expect(opened.status).toBe(200);
      expect(opened.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
      const reader = opened.body?.getReader();
      if (reader === undefined) {
        throw new Error("the subscription has no body");
      }
      return reader;
    };
    const decoder = new TextDecoder();
    const reader = await subscribe("o-2");
    const first = await reader.read();
    expect(decoder.decode(first.value)).toContain('"status":"shipped"');
    const ended = (async () => {
      try {
        while (!(await reader.read()).done) {
          // Drain until the old generation (or process) drops the subscription.
        }
      } catch {
        // A dropped connection.
      }
      return performance.now();
    })();

    // A change to the fake backend's in-memory rows, which the save must undo.
    expect(
      dataOf(await post(dev.url, { query: 'mutation { cancelOrder(id: "o-1") { status } }' }), {
        cancelOrder: { status: "cancelled" },
      }),
    ).toBeDefined();
    expect(
      dataOf(await post(dev.url, ORDER), { order: { id: "o-1", status: "cancelled" } }),
    ).toBeDefined();

    // A save that changes no schema: the reload (or restart) alone starts everything over.
    const savedAt = save(app, MODEL, (source) => `${source}\n// saved\n`);
    // The subscription is dropped promptly, and the new generation (or process) answers within
    // the budget although a subscription was open. The old one answers this query too until it
    // stops (o-1 cancelled): wait for the new one to answer with o-1 open.
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    measured(`${kind}: save with an open subscription → answered`, savedAt, kind);
    const endedAt = await Promise.race([ended, sleep(1000, undefined)]);
    expect(endedAt).toBeDefined();
    expect(dev.output()).toContain("Gratos: the schema is up to date");

    // The new generation has an empty APQ cache: the hash alone is not found.
    expect(await post(dev.url, persisted)).toMatchObject({
      body: { errors: [{ extensions: { code: "PERSISTED_QUERY_NOT_FOUND" } }] },
    });
    // The new generation starts from the fake API's initial rows: the order cancelled before
    // the save is open again, and the shipped one is still shipped.
    expect(dataOf(await post(dev.url, ORDER), OPEN)).toBeDefined();
    expect(
      dataOf(await post(dev.url, { query: '{ order(id: "o-2") { status } }' }), {
        order: { status: "shipped" },
      }),
    ).toBeDefined();
    // A new subscription gets the new generation's events.
    const again = await subscribe("o-3");
    expect(decoder.decode((await again.read()).value)).toContain('"status":"open"');
    expect(
      dataOf(await post(dev.url, { query: 'mutation { cancelOrder(id: "o-3") { status } }' }), {
        cancelOrder: { status: "cancelled" },
      }),
    ).toBeDefined();
    expect(decoder.decode((await again.read()).value)).toContain('"status":"cancelled"');
    await again.cancel();
    expectSaves(dev, restart, 1);
  });
});

describe("pnpm dev, in place", () => {
  it("runs the new code of a resolver's body, in the same process", async () => {
    const { app, dev } = await startDev();
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    const schema = app.read("src/generated/schema.ts");
    const sdl = app.read("src/generated/schema.graphql");

    const savedAt = save(app, MODEL, (source) =>
      source.replace(
        "      return new Order(yield* api.order_get({ id }));\n    }),\n  });\n}\n\n/** A user's orders",
        "      const found = new Order(yield* api.order_get({ id }));\n      found.status = found.status.toUpperCase();\n      return found;\n    }),\n  });\n}\n\n/** A user's orders",
      ),
    );
    await firstGood(dev, ORDER, { order: { id: "o-1", status: "OPEN" } }, BOOT_MS);
    measured("reload: resolver body → new code", savedAt, "reload");
    // The new generation can answer before the supervisor logs its acknowledgement.
    await outputHas(dev, "Gratos: reloaded (");

    // The schema did not change: nothing was written, and the same process answers.
    expect(app.read("src/generated/schema.ts")).toBe(schema);
    expect(app.read("src/generated/schema.graphql")).toBe(sdl);
    expect(dev.output().split("Gratos: the schema is up to date").length - 1).toBe(2);
    expect(dev.pids()).toHaveLength(1);
    expectSaves(dev, false, 1);
  });

  it("settles a mutation running at a reload before its generation's services are released", async () => {
    const { app, dev } = await startDev({
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/models/Slow.ts"),
          // Says it started, then settles once the test writes the release file.
          `import { existsSync } from "node:fs";\nimport { Effect } from "effect";\n\n/** Settles once released. @gqlMutationField */\nexport function slowly(): Effect.Effect<string> {\n  return Effect.sync(() => console.log("TEST: the slow mutation started")).pipe(\n    Effect.andThen(\n      Effect.promise(\n        () =>\n          new Promise<void>((resolve) => {\n            const timer = setInterval(() => {\n              if (existsSync(${JSON.stringify(copy.path("release"))})) {\n                clearInterval(timer);\n                resolve();\n              }\n            }, 20);\n          }),\n      ),\n    ),\n    Effect.andThen(\n      Effect.sync(() => {\n        console.log("TEST: the slow mutation settled");\n        return "done";\n      }),\n    ),\n  );\n}\n`,
        );
        writeFileSync(
          copy.path("src/services/FakeApi.ts"),
          copy
            .read("src/services/FakeApi.ts")
            .replace(
              "  layer: withOrders(SEED_ORDERS),",
              '  layer: Layer.merge(withOrders(SEED_ORDERS), Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => console.log("TEST: the backend was released"))))),',
            ),
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);

    // The mutation starts on generation 1; its client may lose the answer at the reload.
    void post(dev.url, { query: "mutation { slowly }" });
    await outputHas(dev, "TEST: the slow mutation started");
    save(app, MODEL, (source) => `${source}\n// saved\n`);
    await outputHas(dev, "Gratos: reloaded (");
    // The new generation answers while the old one still holds the mutation.
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    expect(dev.output()).not.toContain("TEST: the slow mutation settled");
    expect(dev.output()).not.toContain("TEST: the backend was released");

    writeFileSync(app.path("release"), "");
    await outputHas(dev, "TEST: the backend was released");
    const output = dev.output();
    expect(output.indexOf("TEST: the slow mutation settled")).toBeGreaterThan(-1);
    expect(output.indexOf("TEST: the slow mutation settled")).toBeLessThan(
      output.indexOf("TEST: the backend was released"),
    );
    expectSaves(dev, false, 1);
  });

  it("sees a new model file, a deleted one, and a file the tsconfig newly includes", async () => {
    const { app, dev } = await startDev({
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/models/Hidden.ts"),
          '/** @gqlQueryField */\nexport function hidden(): string {\n  return "hidden";\n}\n',
        );
        writeFileSync(
          copy.path("src/tsconfig.json"),
          copy
            .read("src/tsconfig.json")
            .replace(
              '"exclude": ["generated/**"]',
              '"exclude": ["generated/**", "models/Hidden.ts"]',
            ),
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    await answerMentioning(dev, { query: "{ hidden }" }, "Field hidden is not defined on Query.");

    // A new file.
    const addedAt = save(
      app,
      "src/models/Extra.ts",
      () => '/** @gqlQueryField */\nexport function extra(): string {\n  return "extra";\n}\n',
    );
    await firstGood(dev, { query: "{ extra }" }, { extra: "extra" }, BOOT_MS);
    measured("reload: new file → new field", addedAt, "reload");

    // Deleted.
    rmSync(app.path("src/models/Extra.ts"));
    await answerMentioning(dev, { query: "{ extra }" }, "Field extra is not defined on Query.");

    // The tsconfig alone: the excluded file is now part of the program.
    save(app, "src/tsconfig.json", (source) =>
      source.replace(
        '"exclude": ["generated/**", "models/Hidden.ts"]',
        '"exclude": ["generated/**"]',
      ),
    );
    await firstGood(dev, { query: "{ hidden }" }, { hidden: "hidden" }, BOOT_MS);
    expect(dev.pids()).toHaveLength(1);
  });

  it("takes an edit to a config the tsconfig extends", async () => {
    const { app, dev } = await startDev({
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/models/Hidden.ts"),
          '/** @gqlQueryField */\nexport function hidden(): string {\n  return "hidden";\n}\n',
        );
        // Outside src/: watched through its folder, as a config the tsconfig extends.
        writeFileSync(
          copy.path("tsconfig.base.json"),
          '{ "exclude": ["src/generated/**", "src/models/Hidden.ts"] }\n',
        );
        writeFileSync(
          copy.path("src/tsconfig.json"),
          copy
            .read("src/tsconfig.json")
            .replace('"exclude": ["generated/**"],', "")
            .replace(
              '{\n  "compilerOptions"',
              '{\n  "extends": "../tsconfig.base.json",\n  "compilerOptions"',
            ),
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    await answerMentioning(dev, { query: "{ hidden }" }, "Field hidden is not defined on Query.");

    save(app, "tsconfig.base.json", () => '{ "exclude": ["src/generated/**"] }\n');
    await firstGood(dev, { query: "{ hidden }" }, { hidden: "hidden" }, BOOT_MS);

    // Deleted: TypeScript cannot read the tsconfig. Restored: it builds again.
    rmSync(app.path("tsconfig.base.json"));
    await answerMentioning(dev, { query: "{ hidden }" }, "GRATOS_ERROR");
    writeFileSync(app.path("tsconfig.base.json"), '{ "exclude": ["src/generated/**"] }\n');
    await firstGood(dev, { query: "{ hidden }" }, { hidden: "hidden" }, BOOT_MS);
    expect(dev.pids()).toHaveLength(1);
  });

  it("takes an edit to an extended config that sits where the recursive watch looks away", async () => {
    const { app, dev } = await startDev({
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/models/Hidden.ts"),
          '/** @gqlQueryField */\nexport function hidden(): string {\n  return "hidden";\n}\n',
        );
        // Under src/node_modules, which the recursive watch ignores.
        mkdirSync(copy.path("src/node_modules/base"), { recursive: true });
        writeFileSync(
          copy.path("src/node_modules/base/tsconfig.json"),
          '{ "exclude": ["../../generated/**", "../../models/Hidden.ts"] }\n',
        );
        writeFileSync(
          copy.path("src/tsconfig.json"),
          copy
            .read("src/tsconfig.json")
            .replace('"exclude": ["generated/**"],', "")
            .replace(
              '{\n  "compilerOptions"',
              '{\n  "extends": "./node_modules/base/tsconfig.json",\n  "compilerOptions"',
            ),
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    await answerMentioning(dev, { query: "{ hidden }" }, "Field hidden is not defined on Query.");

    save(
      app,
      "src/node_modules/base/tsconfig.json",
      () => '{ "exclude": ["../../generated/**"] }\n',
    );
    await firstGood(dev, { query: "{ hidden }" }, { hidden: "hidden" }, BOOT_MS);
  });

  it("sees a folder of models moved in, and moved out", async () => {
    const { app, dev } = await startDev({
      prepare: (copy) => {
        mkdirSync(copy.path("extra"));
        writeFileSync(
          copy.path("extra/Extra.ts"),
          '/** @gqlQueryField */\nexport function extra(): string {\n  return "extra";\n}\n',
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    // A named pipe under the root: never opened, so it blocks nothing.
    execFileSync("mkfifo", [app.path("src/models/pipe")]);
    renameSync(app.path("extra"), app.path("src/models/extra"));
    await firstGood(dev, { query: "{ extra }" }, { extra: "extra" }, BOOT_MS);

    // Replaced by another folder with the same file names: its code is the new one.
    mkdirSync(app.path("other"));
    writeFileSync(
      app.path("other/Extra.ts"),
      '/** @gqlQueryField */\nexport function extra(): string {\n  return "replaced";\n}\n',
    );
    renameSync(app.path("src/models/extra"), app.path("extra"));
    renameSync(app.path("other"), app.path("src/models/extra"));
    await firstGood(dev, { query: "{ extra }" }, { extra: "replaced" }, BOOT_MS);

    rmSync(app.path("src/models/extra"), { recursive: true });
    await answerMentioning(dev, { query: "{ extra }" }, "Field extra is not defined on Query.");
  });

  it("takes an extended config restored with its folder", async () => {
    const { app, dev } = await startDev({
      // Extends a config in a folder that does not exist yet.
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/tsconfig.json"),
          copy
            .read("src/tsconfig.json")
            .replace(
              '{\n  "compilerOptions"',
              '{\n  "extends": "../settings/base.json",\n  "compilerOptions"',
            ),
        );
      },
    });
    await answerMentioning(dev, ORDER, "GRATOS_ERROR");
    mkdirSync(app.path("settings"));
    writeFileSync(app.path("settings/base.json"), "{}\n");
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    expect(dev.pids()).toHaveLength(1);
  });

  it("restarts when a folder swap changes a file the app loaded once", async () => {
    const { app, dev } = await startDev({
      prepare: (copy) => {
        mkdirSync(copy.path("src/models/extra"));
        for (const [file, content] of Object.entries(extraWithLabels("first"))) {
          writeFileSync(copy.path(`src/models/extra/${file}`), content);
        }
      },
    });
    await firstGood(dev, { query: "{ extra }" }, { extra: "first" }, BOOT_MS);
    // The same Extra.ts, another labels.json: JSON loads once, so only a restart reads it.
    mkdirSync(app.path("other"));
    for (const [file, content] of Object.entries(extraWithLabels("second"))) {
      writeFileSync(app.path(`other/${file}`), content);
    }
    renameSync(app.path("src/models/extra"), app.path("extra-old"));
    renameSync(app.path("other"), app.path("src/models/extra"));
    await firstGood(dev, { query: "{ extra }" }, { extra: "second" }, BOOT_MS);
    expect(dev.restarts()).toBeGreaterThan(0);
  });

  it.skipIf(withoutPs)(
    "recovers from a killed tsgo on the next save, with no GRATOS_ERROR",
    async () => {
      const { app, dev } = await startDev();
      await firstGood(dev, ORDER, OPEN, BOOT_MS);
      const tsgo = childrenOf(dev.pid).filter(({ command }) => /\/tsc --api\b/.test(command));
      expect(tsgo.length).toBeGreaterThan(0);
      for (const { pid } of tsgo) {
        process.kill(pid, "SIGKILL");
      }
      await sleep(200);

      save(app, MODEL, addLabel);
      await firstGood(dev, LABEL, { order: { label: "o-1:open" } }, BOOT_MS);
      expect(dev.output()).not.toContain("every request answers 500");
      expectSaves(dev, false, 1);
    },
  );
});

describe("the restart fallback", () => {
  it("restarts the app once when a file it loaded once changes", async () => {
    const { app, dev } = await startDev();
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    const savedAt = save(app, "src/server.ts", (source) => `${source}\n// saved\n`);
    await outputHas(dev, "Gratos: restarted (server.ts changed)");
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    measured("restart: server.ts → restarted", savedAt, "restart");
    expect(dev.restarts()).toBe(1);
    expect(dev.pids()).toHaveLength(2);
    expect(dev.reloads()).toBe(0);
  });

  it("starts the app again on the next save after it died", async () => {
    const { app, dev } = await startDev();
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    const [pid] = dev.pids();
    process.kill(pid ?? -1, "SIGKILL");
    await outputHas(dev, "Gratos: the app exited");
    expect(await post(dev.url, ORDER)).toBeUndefined();

    save(app, MODEL, addLabel);
    await firstGood(dev, LABEL, { order: { label: "o-1:open" } }, BOOT_MS);
    expect(dev.pids()).toHaveLength(2);
    expect(dev.output()).toContain("Gratos: restarted (the app was not running)");
  });

  it("stops the app when only the supervisor is signalled, even while it restarts it", async () => {
    const { app, dev } = await startDev({
      // The app's backend holds its release for 1.5 s: a restart is caught stopping it.
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/services/FakeApi.ts"),
          copy
            .read("src/services/FakeApi.ts")
            .replace(
              "  layer: withOrders(SEED_ORDERS),",
              '  layer: Layer.merge(withOrders(SEED_ORDERS), Layer.effectDiscard(Effect.addFinalizer(() => Effect.andThen(Effect.sync(() => console.log("TEST: releasing")), Effect.sleep("1500 millis"))))),',
            ),
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    save(app, "src/server.ts", (source) => `${source}\n// saved\n`);
    // The restart is stopping the old app, which holds its shutdown: now stop the supervisor.
    await outputHas(dev, "TEST: releasing");
    await stopSupervisor(dev);
    // It waited for the old app to exit, and started no new one.
    expect(dev.pids()).toHaveLength(1);
    expect(dev.pids().filter(alive)).toEqual([]);
  });

  it("stops during a boot that never finishes, without waiting for its deadline", async () => {
    const { dev } = await startDev({
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/services/FakeApi.ts"),
          copy
            .read("src/services/FakeApi.ts")
            .replace(
              "  layer: withOrders(SEED_ORDERS),",
              '  layer: Layer.provideMerge(withOrders(SEED_ORDERS), Layer.effectDiscard(Effect.andThen(Effect.sync(() => console.log("TEST: stalling")), Effect.never))),',
            ),
        );
      },
    });
    await outputHas(dev, "TEST: stalling");
    // The boot deadline is 30 s; the stop takes the app's own shutdown, at most the 5 s SIGKILL.
    expect(await stopSupervisor(dev)).toBeLessThan(8000);
    await sleep(200);
    expect(dev.pids().filter(alive)).toEqual([]);
    expect(dev.pids()).toHaveLength(1);
  });

  it("replaces an app that does not apply a generation in time, once", async () => {
    const { app, dev } = await startDev({
      env: { GRATOS_DEV_TEST_LIMITS: '{"appliedTimeoutMs":3000}' },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    const stall = app.path("stall");
    writeFileSync(stall, "");
    save(
      app,
      "src/services/FakeApi.ts",
      (source) =>
        `import { existsSync } from "node:fs";\n${source.replace(
          "  layer: withOrders(SEED_ORDERS),",
          `  layer: Layer.provideMerge(withOrders(SEED_ORDERS), Layer.effectDiscard(Effect.suspend(() => existsSync(${JSON.stringify(stall)}) ? Effect.andThen(Effect.sync(() => console.log("TEST: stalling")), Effect.never) : Effect.void))),`,
        )}`,
    );
    await outputHas(dev, "TEST: stalling");
    rmSync(stall);
    await outputHas(dev, "Gratos: restarted (the app did not apply generation");
    await firstGood(dev, ORDER, OPEN, BOOT_MS);
    expect(dev.restarts()).toBe(1);
    expect(dev.pids()).toHaveLength(2);
  });

  it("restarts once for a rewritten output the app loaded once, and sees an edit to it by hand", async () => {
    const { app, dev } = await startDev({
      // The generated schema, loaded without a version at boot: a reload cannot reach it.
      prepare: (copy) => {
        writeFileSync(
          copy.path("src/server.ts"),
          `import "./generated/schema.ts";\n${copy.read("src/server.ts")}`,
        );
      },
    });
    await firstGood(dev, ORDER, OPEN, BOOT_MS);

    save(app, MODEL, addLabel);
    await firstGood(dev, LABEL, { order: { label: "o-1:open" } }, BOOT_MS);
    await sleep(500);
    expect(dev.restarts()).toBe(1);

    save(app, "src/generated/schema.ts", (source) => `${source}\n// edited by hand\n`);
    await until(async () => (dev.restarts() === 2 ? true : undefined), {
      timeoutMs: BOOT_MS,
      message: "the hand edit restarted nothing",
      app: dev,
    });
    await firstGood(dev, LABEL, { order: { label: "o-1:open" } }, BOOT_MS);
    // The supervisor wrote the file back; its own write restarts nothing.
    await sleep(500);
    expect(dev.restarts()).toBe(2);
    expect(app.read("src/generated/schema.ts")).not.toContain("// edited by hand");
  });
});

describe("timings", () => {
  it("are reported", () => {
    // oxlint-disable-next-line no-console
    console.log(
      `dev-loop timings (${
        BOUNDS.reloadBudgetMs === undefined
          ? "CI: reported, not asserted"
          : `budgets ${BOUNDS.reloadBudgetMs} ms for a reload, ${String(BOUNDS.latencyBudgetMs)} ms for a restart`
      }; correctness bound ${BOUNDS.correctnessBoundMs} ms):\n  ${timings
        .map(({ name, ms }) => `${name}: ${ms} ms`)
        .join("\n  ")}`,
    );
    expect(timings.length).toBeGreaterThan(0);
  });
});
