// A tracer for test/devServe.test.ts: each span, when it ends, is printed as one `SPAN {json}`
// line on stdout (the test reads the app process's output), with the name of the tracer that
// made it.
import { Layer, Tracer } from "effect";
import type { Exit } from "effect";

export interface PrintedSpan {
  readonly tracer: string;
  readonly name: string;
  readonly kind: string;
  readonly spanId: string;
  readonly traceId: string;
  readonly parent: string | null;
}

class PrintedNativeSpan extends Tracer.NativeSpan {
  readonly tracerName: string;

  constructor(options: ConstructorParameters<typeof Tracer.NativeSpan>[0], tracerName: string) {
    super(options);
    this.tracerName = tracerName;
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    super.end(endTime, exit);
    const printed: PrintedSpan = {
      tracer: this.tracerName,
      name: this.name,
      kind: this.kind,
      spanId: this.spanId,
      traceId: this.traceId,
      parent: this.parent._tag === "Some" ? this.parent.value.spanId : null,
    };
    process.stdout.write(`SPAN ${JSON.stringify(printed)}\n`);
  }
}

/** A tracer named `name` whose spans print themselves. */
export const printingTracer = (name: string) =>
  Layer.succeed(
    Tracer.Tracer,
    Tracer.make({ span: (options) => new PrintedNativeSpan(options, name) }),
  );
