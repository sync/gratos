// The compile playground's worker client (app/compile/session.ts), over a fake Worker and fake
// timers: one compile at a time, each with its own deadline; only the latest source waits; an
// edit makes the answer in flight out of date; a worker that cannot be made, or fails to load,
// is reported.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COMPILE_TIMEOUT_MS, CompileSession } from "../app/compile/session.ts";
import type { SessionState } from "../app/compile/session.ts";

interface Posted {
  readonly id: number;
  readonly files: Readonly<Record<string, string>>;
  readonly config?: unknown;
}

/** The workers the session made, newest last. */
let workers: Array<FakeWorker> = [];

class FakeWorker extends EventTarget {
  readonly posted: Array<Posted> = [];
  terminated = false;
  constructor() {
    super();
    workers.push(this);
  }
  postMessage(message: Posted): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  /** The worker answers. */
  send(data: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

const compiled = (sdl: string) => ({
  result: { _tag: "Compiled", files: [{ path: "schema.graphql", content: sdl }], warnings: [] },
});

let states: Array<SessionState>;
const session = () =>
  new CompileSession((state) => {
    states.push(state);
  });
const last = () => states.at(-1);
const worker = (): FakeWorker => {
  const current = workers.at(-1);
  if (current === undefined) {
    throw new Error("no worker was made");
  }
  return current;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
  workers = [];
  states = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("CompileSession", () => {
  it("compiles once the worker is ready, and reports the answer", () => {
    const current = session();
    current.compile("a");
    expect(last()?.kind).toBe("loading");
    expect(worker().posted).toEqual([]);
    worker().send({ ready: true });
    expect(worker().posted).toEqual([{ id: 1, files: { "models.ts": "a" } }]);
    worker().send({ id: 1, ...compiled("A") });
    expect(last()).toMatchObject({ kind: "compiled", result: { _tag: "Compiled" } });
  });

  it("posts the config beside the source", () => {
    const current = session();
    current.compile("a", { nullableByDefault: false });
    worker().send({ ready: true });
    expect(worker().posted).toEqual([
      { id: 1, files: { "models.ts": "a" }, config: { nullableByDefault: false } },
    ]);
  });

  it("keeps one compile in flight, with its own deadline, and only the latest source waiting", () => {
    const current = session();
    current.compile("a");
    worker().send({ ready: true });
    vi.advanceTimersByTime(4000);
    current.compile("b");
    current.compile("c");
    // b and c wait for a: nothing more is posted, and a's deadline is not reset.
    expect(worker().posted.map((message) => message.files["models.ts"])).toEqual(["a"]);
    vi.advanceTimersByTime(COMPILE_TIMEOUT_MS - 4000);
    expect(last()?.kind).toBe("timed-out");
    expect(worker().terminated).toBe(true);
  });

  it("sends the waiting source once the one in flight answers, and reports only that one", () => {
    const current = session();
    current.compile("a");
    worker().send({ ready: true });
    current.compile("b");
    worker().send({ id: 1, ...compiled("A") });
    // a's answer is out of date: b is posted, and a is never shown.
    expect(worker().posted.map((message) => message.files["models.ts"])).toEqual(["a", "b"]);
    expect(states.some((state) => state.kind === "compiled")).toBe(false);
    worker().send({ id: 2, ...compiled("B") });
    expect(last()).toMatchObject({
      kind: "compiled",
      result: { files: [{ content: "B" }] },
    });
  });

  it("never shows an answer that an edit made out of date", () => {
    const current = session();
    current.compile("a");
    worker().send({ ready: true });
    current.edited();
    worker().send({ id: 1, ...compiled("A") });
    expect(states.some((state) => state.kind === "compiled")).toBe(false);
  });

  it("drops a waiting source when the reader edits before the worker is ready", () => {
    const current = session();
    current.compile("a");
    current.edited();
    worker().send({ ready: true });
    expect(worker().posted).toEqual([]);
    current.compile("ab");
    expect(worker().posted.map((message) => message.files["models.ts"])).toEqual(["ab"]);
  });

  it("reports a worker that fails to load, and starts a new one on the next compile", () => {
    const current = session();
    current.compile("a");
    worker().dispatchEvent(new Event("error", { cancelable: true }));
    expect(last()?.kind).toBe("unavailable");
    expect(workers).toHaveLength(1);
    current.compile("a");
    expect(workers).toHaveLength(2);
    expect(last()?.kind).toBe("loading");
  });

  it("reports a worker that cannot be made", () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("blocked");
        }
      },
    );
    session().compile("a");
    expect(last()?.kind).toBe("unavailable");
  });
});
