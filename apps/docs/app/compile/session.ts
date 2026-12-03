// The compile playground's worker, from the page's side (docs/plan.html "A compile playground",
// P3). The worker is P1's bundle, compiler.js, which Vite emits as it is, under a hashed name
// (`?url&no-inline`: never bundled again as a worker entry). A session starts it on first use,
// never on load, and then:
// - compiles the latest source once the worker says it is ready (its download is never timed);
// - runs one compile at a time, each with its own deadline: a newer source waits for it, and only
//   the latest one is kept; an edit makes the answer in flight out of date, so it never replaces
//   the output;
// - ends the worker when a compile takes more than COMPILE_TIMEOUT_MS: the next compile starts a
//   new one;
// - reports a worker that fails to load (offline, or a deploy removed its file), and starts again
//   on the next compile;
// - is handed from one editor to the next (picking an example, opening a link) while it has no
//   compile in flight (docs/plan.html "Faster everywhere", S4): the source the last editor queued
//   is dropped, and its states go to the new editor, so a worker still loading never compiles the
//   last editor's code. A session with a compile in flight is stopped instead, as before.
// Each answer is matched to its request by id.
import compilerUrl from "./compiler.js?url&no-inline";
import type { CompileResult } from "gratos/compile";

/** A compile that takes longer ends the worker. */
export const COMPILE_TIMEOUT_MS = 5000;

export type SessionState =
  | { readonly kind: "loading" }
  | { readonly kind: "compiling" }
  | { readonly kind: "compiled"; readonly result: CompileResult; readonly ms: number }
  | { readonly kind: "timed-out" }
  | { readonly kind: "unavailable" };

interface Answer {
  readonly ready?: unknown;
  readonly id?: unknown;
  readonly result?: CompileResult;
  readonly error?: unknown;
}

export class CompileSession {
  private worker: Worker | undefined;
  private ready = false;
  /** The source to compile next, and its config, once the worker is free. */
  private queued: { readonly source: string; readonly config: unknown } | undefined;
  /** The compile the worker is running: one at a time, each with its own deadline. */
  private inFlight: { readonly id: number; readonly started: number } | undefined;
  /** The reader edited since the compile in flight started: its answer is out of date. */
  private stale = false;
  private nextId = 1;
  private timer: ReturnType<typeof setTimeout> | undefined;

  private onState: (state: SessionState) => void;

  constructor(onState: (state: SessionState) => void) {
    this.onState = onState;
  }

  /** Starts the worker, if it is not running. */
  start(): void {
    if (this.worker !== undefined) {
      return;
    }
    this.ready = false;
    this.onState({ kind: "loading" });
    let worker: Worker;
    try {
      worker = new Worker(compilerUrl, { type: "module" });
    } catch {
      this.onState({ kind: "unavailable" });
      return;
    }
    this.worker = worker;
    worker.addEventListener("message", (event: MessageEvent<Answer>) => {
      if (this.worker === worker) {
        this.answer(event.data);
      }
    });
    worker.addEventListener("error", (event) => {
      event.preventDefault();
      if (this.worker === worker) {
        this.stop();
        this.onState({ kind: "unavailable" });
      }
    });
  }

  /**
   * The reader edited: the answer to the compile in flight, if any, is out of date, and so is a
   * source still waiting (the debounced compile of the new one follows).
   */
  edited(): void {
    this.stale = this.inFlight !== undefined;
    this.queued = undefined;
  }

  /**
   * Compiles `source` (with `config`, the `gratos` key's value, Gratos' defaults without one) once
   * the worker is ready and free (a compile in flight finishes first, and
   * only the latest source waits); starts the worker if it is not running.
   */
  compile(source: string, config?: unknown): void {
    this.queued = { source, config };
    if (this.worker !== undefined && !this.ready) {
      // A worker still loading, handed over from another editor: this one says so too.
      this.onState({ kind: "loading" });
    }
    this.start();
    this.dispatch();
  }

  /**
   * Hands the session to a new editor, whose states go to `onState`: the source still waiting is
   * dropped. Returns false, having stopped the worker, when a compile is in flight: its answer was
   * for the last editor, and its deadline ends with it.
   */
  handOver(onState: (state: SessionState) => void): boolean {
    if (this.inFlight !== undefined) {
      this.stop();
      return false;
    }
    this.queued = undefined;
    this.stale = false;
    this.onState = onState;
    return true;
  }

  /** Ends the worker (the page is leaving, or a compile took too long). */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.inFlight = undefined;
    this.queued = undefined;
    this.stale = false;
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
  }

  private dispatch(): void {
    const { worker, queued } = this;
    if (
      worker === undefined ||
      !this.ready ||
      this.inFlight !== undefined ||
      queued === undefined
    ) {
      return;
    }
    const id = this.nextId++;
    this.queued = undefined;
    this.stale = false;
    this.inFlight = { id, started: performance.now() };
    this.timer = setTimeout(() => {
      this.stop();
      this.onState({ kind: "timed-out" });
    }, COMPILE_TIMEOUT_MS);
    this.onState({ kind: "compiling" });
    worker.postMessage({ id, files: { "models.ts": queued.source }, config: queued.config });
  }

  private answer(data: Answer): void {
    if (data.ready === true) {
      this.ready = true;
      this.dispatch();
      return;
    }
    const { inFlight } = this;
    if (inFlight === undefined || data.id !== inFlight.id) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    this.inFlight = undefined;
    const { stale } = this;
    this.stale = false;
    // A newer source waits, or the reader edited since: this answer is out of date.
    if (stale || this.queued !== undefined) {
      this.dispatch();
      return;
    }
    const ms = performance.now() - inFlight.started;
    const result: CompileResult = data.result ?? {
      _tag: "Failed",
      message: typeof data.error === "string" ? data.error : "The compiler failed.",
    };
    this.onState({ kind: "compiled", result, ms });
  }
}
