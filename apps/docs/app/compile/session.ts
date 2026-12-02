// The compile playground's worker, from the page's side (docs/plan.html "A compile playground",
// P3). The worker is P1's bundle, compiler.js, which Vite emits as it is, under a hashed name
// (`?url&no-inline`: never bundled again as a worker entry). A session starts it on first use,
// never on load, and then:
// - compiles the latest source once the worker says it is ready (its download is never timed);
// - ends the worker when a compile takes more than COMPILE_TIMEOUT_MS: the next compile starts a
//   new one;
// - reports a worker that fails to load (offline, or a deploy removed its file), and starts again
//   on the next compile.
// Each answer is matched to its request by id, so a late answer to an older source is dropped.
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
  private latest: string | undefined;
  private pending: { readonly id: number; readonly started: number } | undefined;
  private nextId = 1;
  private timer: ReturnType<typeof setTimeout> | undefined;

  private readonly onState: (state: SessionState) => void;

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
    const worker = new Worker(compilerUrl, { type: "module" });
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

  /** Compiles `source` now, or once the worker is ready; starts it if it is not running. */
  compile(source: string): void {
    this.latest = source;
    this.start();
    if (this.ready) {
      this.send();
    }
  }

  /** Ends the worker (the page is leaving, or a compile took too long). */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
  }

  private send(): void {
    const { worker, latest } = this;
    if (worker === undefined || latest === undefined) {
      return;
    }
    const id = this.nextId++;
    this.pending = { id, started: performance.now() };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.stop();
      this.onState({ kind: "timed-out" });
    }, COMPILE_TIMEOUT_MS);
    this.onState({ kind: "compiling" });
    worker.postMessage({ id, files: { "models.ts": latest } });
  }

  private answer(data: Answer): void {
    if (data.ready === true) {
      this.ready = true;
      this.send();
      return;
    }
    const { pending } = this;
    if (pending === undefined || data.id !== pending.id) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    const ms = performance.now() - pending.started;
    const result: CompileResult = data.result ?? {
      _tag: "Failed",
      message: typeof data.error === "string" ? data.error : "The compiler failed.",
    };
    this.onState({ kind: "compiled", result, ms });
  }
}
